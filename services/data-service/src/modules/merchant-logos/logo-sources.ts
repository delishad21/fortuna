import { LogoRejected, normaliseLogo } from "./logo-image";
import { FetchRefused, safeGet, type SafeGet } from "./safe-fetch";

/**
 * Where a domain's logo comes from: logo.dev's logo API when a secret key is
 * set, else the site's own icons (apple-touch-icon, the largest manifest or
 * link icon, /favicon.ico).
 */

export type LogoResult =
  | { found: true; png: Buffer; source: "logo.dev" | "site"; sourceUrl: string; askedLogoDev?: boolean }
  /** retryable: a temporary failure (not indexed yet, rate limited, site down); look again later. */
  | { found: false; reason: string; retryable?: boolean; stopRun?: boolean; askedLogoDev?: boolean };

/**
 * LOGO_DEV_TOKEN: the logo.dev secret key (sk_…). Its free plan allows
 * storing what the logo API returns; the publishable key (pk_…) is only for
 * loading img.logo.dev in a browser, so it isn't used here. Never logged.
 */
let refusedKey: string | null = null;
export function logoDevKey() {
  const key = process.env.LOGO_DEV_TOKEN?.trim();
  return key && key.startsWith("sk_") && key !== refusedKey ? key : null;
}

let warnedAboutKey = false;
export function warnIfPublishableKey() {
  const key = process.env.LOGO_DEV_TOKEN?.trim();
  if (key && !key.startsWith("sk_") && !warnedAboutKey) {
    warnedAboutKey = true;
    console.warn("LOGO_DEV_TOKEN isn't a logo.dev secret key (sk_…); using site icons only");
  }
}

/** logo.dev's logo API: a signed download URL for the domain's logo, or 404 when it has none. */
export async function logoFromLogoDev(
  domain: string,
  key: string,
  options: { request?: typeof fetch; get?: SafeGet } = {},
): Promise<LogoResult> {
  const request = options.request ?? fetch;
  const get = options.get ?? safeGet;
  let response: Response;
  try {
    response = await request(`https://api.logo.dev/v2/brands/logo?domain=${encodeURIComponent(domain)}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return { found: false, reason: "logo.dev unreachable", retryable: true };
  }
  if (response.status === 404) return { found: false, reason: "not_found" };
  if (response.status === 202) return { found: false, reason: "not_indexed", retryable: true };
  if (response.status === 429) return { found: false, reason: "logo.dev rate limit", retryable: true, stopRun: true };
  if (response.status === 401 || response.status === 403)
    return { found: false, reason: "key_refused", retryable: true };
  if (!response.ok) return { found: false, reason: `logo.dev answered ${response.status}`, retryable: true };
  const body = (await response.json().catch(() => null)) as {
    data?: { status?: string; url?: string; kind?: string };
  } | null;
  const data = body?.data;
  if (data?.status === "not_indexed") return { found: false, reason: "not_indexed", retryable: true };
  if (data?.status !== "ready" || typeof data.url !== "string") return { found: false, reason: "not_found" };
  let url: URL;
  try {
    url = new URL(data.url);
  } catch {
    return { found: false, reason: "not_found" };
  }
  if (url.hostname !== "img.logo.dev") return { found: false, reason: "unexpected download host" };
  url.searchParams.set("size", "256");
  url.searchParams.set("format", "png");
  try {
    const download = await get(url, { accept: "image" });
    // Stored by URL without its signature (the signature is the credential).
    return { found: true, png: await normaliseLogo(download.bytes), source: "logo.dev", sourceUrl: `logo.dev:${domain}` };
  } catch (error) {
    if (error instanceof LogoRejected) return { found: false, reason: error.reason };
    return { found: false, reason: "logo.dev download failed", retryable: true };
  }
}

type IconCandidate = { url: URL; size: number; kind: "apple" | "manifest" | "link" | "favicon" };

function attribute(tag: string, name: string) {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match ? (match[2] ?? match[3] ?? match[4] ?? "").trim() : null;
}

function largestSize(sizes: string | null | undefined) {
  if (!sizes) return 0;
  return Math.max(
    0,
    ...sizes.split(/\s+/).map((size) => {
      const [width, height] = size.toLowerCase().split("x").map(Number);
      return Number.isFinite(width) && Number.isFinite(height) ? Math.min(width, height) : 0;
    }),
  );
}

const SVG = /\.svg(\?|#|$)/i;

/** The icons a page declares, best first. */
export function iconsInPage(html: string, base: URL): { icons: IconCandidate[]; manifest: URL | null } {
  const head = html.slice(0, 256 * 1024);
  const icons: IconCandidate[] = [];
  let manifest: URL | null = null;
  for (const [tag] of head.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attribute(tag, "rel") || "").toLowerCase().split(/\s+/);
    const href = attribute(tag, "href");
    if (!href) continue;
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      continue;
    }
    if (rel.includes("manifest")) manifest ??= url;
    const type = (attribute(tag, "type") || "").toLowerCase();
    if (SVG.test(url.pathname) || type.includes("svg") || rel.includes("mask-icon")) continue;
    if (rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed"))
      icons.push({ url, size: largestSize(attribute(tag, "sizes")) || 180, kind: "apple" });
    else if (rel.includes("icon"))
      icons.push({ url, size: largestSize(attribute(tag, "sizes")), kind: "link" });
  }
  return { icons, manifest };
}

export function iconsInManifest(json: unknown, base: URL): IconCandidate[] {
  const icons = (json as { icons?: unknown })?.icons;
  if (!Array.isArray(icons)) return [];
  const found: IconCandidate[] = [];
  for (const icon of icons.slice(0, 50)) {
    const { src, sizes, type, purpose } = (icon || {}) as Record<string, unknown>;
    if (typeof src !== "string") continue;
    if (typeof purpose === "string" && /monochrome/.test(purpose) && !/any/.test(purpose)) continue;
    if (typeof type === "string" && type.includes("svg")) continue;
    try {
      const url = new URL(src, base);
      if (!SVG.test(url.pathname))
        found.push({ url, size: largestSize(typeof sizes === "string" ? sizes : null), kind: "manifest" });
    } catch {
      // skip
    }
  }
  return found;
}

/** apple-touch-icon first, then the largest manifest or link icon, then /favicon.ico. */
export function rankIcons(candidates: IconCandidate[], origin: URL): IconCandidate[] {
  const rank = { apple: 0, manifest: 1, link: 1, favicon: 2 };
  const seen = new Set<string>();
  return [
    ...candidates,
    { url: new URL("/apple-touch-icon.png", origin), size: 180, kind: "favicon" as const },
    { url: new URL("/favicon.ico", origin), size: 0, kind: "favicon" as const },
  ]
    .sort((a, b) => rank[a.kind] - rank[b.kind] || b.size - a.size)
    .filter((icon) => {
      const href = icon.url.href;
      if (seen.has(href)) return false;
      seen.add(href);
      return true;
    });
}

const SITE_BUDGET_MS = 30000;

/** The site's own icon, from its home page, its manifest, or the well-known paths. */
export async function logoFromSite(domain: string, get: SafeGet = safeGet): Promise<LogoResult> {
  let timer: NodeJS.Timeout | undefined;
  const budget = new Promise<LogoResult>((resolve) => {
    timer = setTimeout(() => resolve({ found: false, reason: "site_too_slow", retryable: true }), SITE_BUDGET_MS);
  });
  try {
    return await Promise.race([siteIcon(domain, get), budget]);
  } finally {
    clearTimeout(timer);
  }
}

async function siteIcon(domain: string, get: SafeGet): Promise<LogoResult> {
  let page: { url: URL; html: string } | null = null;
  let unreachable = false;
  for (const host of [domain, `www.${domain}`]) {
    try {
      const response = await get(`https://${host}/`, { accept: "html" });
      page = { url: response.url, html: response.bytes.toString("utf8") };
      break;
    } catch (error) {
      if (!(error instanceof FetchRefused) || error.status === undefined) unreachable = true;
    }
  }
  const origin = page?.url ?? new URL(`https://${domain}/`);
  const candidates: IconCandidate[] = [];
  if (page) {
    const { icons, manifest } = iconsInPage(page.html, page.url);
    candidates.push(...icons);
    if (manifest)
      try {
        const response = await get(manifest, { accept: "json" });
        candidates.push(...iconsInManifest(JSON.parse(response.bytes.toString("utf8")), response.url));
      } catch {
        // No usable manifest.
      }
  }
  let lastReason = page ? "no_icon" : "site_unreachable";
  for (const icon of rankIcons(candidates, origin).slice(0, 5)) {
    try {
      const response = await get(icon.url, { accept: "image" });
      return { found: true, png: await normaliseLogo(response.bytes), source: "site", sourceUrl: response.url.href };
    } catch (error) {
      if (error instanceof LogoRejected) lastReason = error.reason;
    }
  }
  return { found: false, reason: lastReason, retryable: !page && unreachable };
}

/** logo.dev first when there's a key, then the site's icon. */
export async function findLogo(
  domain: string,
  options: { key?: string | null; request?: typeof fetch; get?: SafeGet } = {},
): Promise<LogoResult> {
  const key = options.key === undefined ? logoDevKey() : options.key;
  let fromLogoDev: LogoResult | null = null;
  if (key) {
    fromLogoDev = await logoFromLogoDev(domain, key, options);
    if (fromLogoDev.found) return { ...fromLogoDev, askedLogoDev: true };
    if (fromLogoDev.stopRun) return fromLogoDev;
    if (fromLogoDev.reason === "key_refused") {
      // Site icons until the service restarts with a working key.
      refusedKey = key;
      console.warn("logo.dev refused LOGO_DEV_TOKEN; using site icons only");
      fromLogoDev = null;
    }
  }
  // logo.dev gave its answer (it has no logo for the domain).
  const askedLogoDev = !!fromLogoDev && !fromLogoDev.found && !fromLogoDev.retryable;
  const fromSite = await logoFromSite(domain, options.get);
  if (fromSite.found) return { ...fromSite, askedLogoDev };
  // Not indexed yet at logo.dev: worth another try later even if the site had nothing.
  if (fromLogoDev && !fromLogoDev.found && fromLogoDev.retryable) return fromLogoDev;
  return { ...fromSite, askedLogoDev };
}

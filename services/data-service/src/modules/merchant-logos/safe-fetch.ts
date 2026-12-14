import { lookup as dnsLookup } from "node:dns";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";

/**
 * GETs from sites we don't control (a merchant's home page and icons): https
 * only, public addresses only (checked on the address actually connected to,
 * so a DNS answer can't swap in a private one), a size cap, a timeout, and
 * only the content types asked for.
 */

export const SITE_MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;

export class FetchRefused extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** Loopback, private, link-local, CGNAT, multicast and reserved addresses. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 6) {
    const lower = address.toLowerCase();
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    if (lower.startsWith("::ffff:")) return true;
    return (
      lower === "::" || lower === "::1" || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) ||
      lower.startsWith("ff") || lower.startsWith("64:ff9b") || lower.startsWith("2001:db8") ||
      lower.startsWith("100::")
    );
  }
  if (family !== 4) return true;
  const [a, b] = address.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) ||
    (a === 100 && b >= 64 && b <= 127) || a >= 224
  );
}

/** A DNS lookup that refuses names resolving to a private address. */
export const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    const list = addresses as unknown as Array<{ address: string; family: number }>;
    if (!list.length || list.some((entry) => isPrivateAddress(entry.address)))
      return callback(new FetchRefused(`${hostname} isn't a public address`) as NodeJS.ErrnoException, "", 0);
    if ((options as { all?: boolean }).all) return (callback as any)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

/** Checks a URL before any request: https, a hostname, no credentials or odd ports. */
export function checkUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchRefused("Not a URL");
  }
  if (url.protocol !== "https:") throw new FetchRefused("Only https is fetched");
  if (url.username || url.password) throw new FetchRefused("URLs with credentials aren't fetched");
  if (url.port && url.port !== "443") throw new FetchRefused("Only the standard https port is fetched");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) ? isPrivateAddress(host) : !host.includes(".") || /\.(local|internal|localhost)$/i.test(host))
    throw new FetchRefused(`${host} isn't a public address`);
  return url;
}

export type SafeResponse = { url: URL; contentType: string; bytes: Buffer };

/** https.get, replaceable in tests. */
export type Transport = typeof https.get;

export type SafeGet = (
  url: string | URL,
  options: { accept: "image" | "html" | "json"; maxBytes?: number; transport?: Transport },
) => Promise<SafeResponse>;

const ACCEPTS = {
  image: { header: "image/png,image/webp,image/*;q=0.8", ok: (type: string) => type.startsWith("image/") && type !== "image/svg+xml" },
  html: { header: "text/html", ok: (type: string) => type === "text/html" || type === "application/xhtml+xml" },
  json: { header: "application/manifest+json,application/json", ok: (type: string) => /^application\/(manifest\+)?json$/.test(type) },
};

function getOnce(url: URL, accept: keyof typeof ACCEPTS, maxBytes: number, transport: Transport) {
  return new Promise<{ status: number; location?: string; contentType: string; bytes: Buffer }>((resolve, reject) => {
    const request = transport(
      url,
      {
        lookup: publicOnlyLookup,
        timeout: TIMEOUT_MS,
        headers: {
          accept: ACCEPTS[accept].header,
          "user-agent": "Mozilla/5.0 (compatible; FortunaLogoFetcher/1.0)",
          "accept-encoding": "identity",
        },
      },
      (response) => {
        const status = response.statusCode || 0;
        const contentType = String(response.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        if (status >= 300 && status < 400) {
          response.resume();
          return resolve({ status, location: response.headers.location, contentType, bytes: Buffer.alloc(0) });
        }
        if (status !== 200) {
          response.resume();
          return reject(new FetchRefused(`${url.hostname} answered ${status}`, status));
        }
        if (!ACCEPTS[accept].ok(contentType)) {
          response.destroy();
          return reject(new FetchRefused(`${url.hostname} sent ${contentType || "no content type"}`));
        }
        if (accept !== "html" && Number(response.headers["content-length"] || 0) > maxBytes) {
          response.destroy();
          return reject(new FetchRefused(`${url.hostname} sent more than ${maxBytes} bytes`));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size <= maxBytes) return void chunks.push(chunk);
          response.destroy();
          // A page's icons are declared in its head: the first part is enough.
          if (accept === "html") resolve({ status, contentType, bytes: Buffer.concat(chunks) });
          else reject(new FetchRefused(`${url.hostname} sent more than ${maxBytes} bytes`));
        });
        response.on("end", () => resolve({ status, contentType, bytes: Buffer.concat(chunks) }));
        response.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new FetchRefused(`${url.hostname} timed out`)));
    request.on("error", reject);
    setTimeout(() => request.destroy(new FetchRefused(`${url.hostname} timed out`)), TIMEOUT_MS * 2).unref();
  });
}

/** The guarded GET; redirects are followed (at most 3) and each hop is checked again. */
export const safeGet: SafeGet = async (raw, { accept, maxBytes = SITE_MAX_BYTES, transport = https.get }) => {
  let url = checkUrl(raw);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await getOnce(url, accept, maxBytes, transport);
    if (response.status === 200) return { url, contentType: response.contentType, bytes: response.bytes };
    if (!response.location) throw new FetchRefused(`${url.hostname} redirected nowhere`);
    url = checkUrl(new URL(response.location, url));
  }
  throw new FetchRefused("Too many redirects");
};

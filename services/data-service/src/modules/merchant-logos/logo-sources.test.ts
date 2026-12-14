import { describe, it } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { LOGO_SIZE, LogoRejected, largestIcoImage, normaliseLogo } from "./logo-image";
import { findLogo, iconsInManifest, iconsInPage, logoFromLogoDev, rankIcons } from "./logo-sources";
import { FetchRefused, type SafeGet } from "./safe-fetch";

/** A two-colour "logo": a red square with a white bar across it. */
async function logo(width: number, height = width) {
  const bar = await sharp({ create: { width, height: Math.max(1, Math.round(height / 4)), channels: 4, background: "#ffffff" } }).png().toBuffer();
  return sharp({ create: { width, height, channels: 4, background: "#e01b22" } })
    .composite([{ input: bar, top: Math.round(height / 3), left: 0 }])
    .png()
    .toBuffer();
}
const flat = (size: number, background: string | sharp.RGBA) =>
  sharp({ create: { width: size, height: size, channels: 4, background } }).png().toBuffer();

/** A .ico holding one 32-bit bitmap of the given colour. */
function bitmapIco(size: number, bgra: [number, number, number, number]) {
  const header = 40;
  const pixels = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) pixels.set(i % 7 === 0 ? [255, 255, 255, 255] : bgra, i * 4);
  const mask = Buffer.alloc(Math.ceil(size / 32) * 4 * size);
  const dib = Buffer.alloc(header);
  dib.writeUInt32LE(header, 0);
  dib.writeInt32LE(size, 4);
  dib.writeInt32LE(size * 2, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(32, 14);
  const image = Buffer.concat([dib, pixels, mask]);
  const dir = Buffer.alloc(22);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(1, 4);
  dir[6] = size;
  dir[7] = size;
  dir.writeUInt32LE(image.length, 14);
  dir.writeUInt32LE(22, 18);
  return Buffer.concat([dir, image]);
}

describe("logo images", () => {
  it("re-encodes a logo as a square PNG", async () => {
    const result = await normaliseLogo(await logo(200, 100));
    const meta = await sharp(result).metadata();
    assert.equal(meta.format, "png");
    assert.equal(meta.width, LOGO_SIZE);
    assert.equal(meta.height, LOGO_SIZE);
  });

  it("refuses icons that are too small, blank or a flat placeholder", async () => {
    const reason = (input: Promise<Buffer>) =>
      input.then(
        () => null,
        (error) => (error instanceof LogoRejected ? error.reason : String(error)),
      );
    assert.equal(await reason(logo(32).then(normaliseLogo)), "too_small");
    assert.equal(await reason(flat(128, { r: 0, g: 0, b: 0, alpha: 0 }).then(normaliseLogo)), "blank");
    assert.equal(await reason(flat(128, "#cccccc").then(normaliseLogo)), "placeholder");
    assert.equal(await reason(normaliseLogo(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))), "not_an_image");
  });

  it("reads bitmap and PNG entries of a .ico file", async () => {
    const ico = bitmapIco(64, [34, 27, 224, 255]);
    const found = largestIcoImage(ico);
    assert.ok(found && "rgba" in found && found.width === 64);
    assert.equal((await sharp(await normaliseLogo(ico)).metadata()).width, LOGO_SIZE);
  });
});

describe("logo sources", () => {
  const imageGet = (png: Buffer, seen: string[] = []): SafeGet =>
    async (url) => {
      seen.push(String(url));
      return { url: new URL(String(url)), contentType: "image/png", bytes: png };
    };

  it("downloads logo.dev's logo as a PNG, with the key only in the API header", async () => {
    const calls: Array<{ url: string; auth: string | null }> = [];
    const request = (async (url: string, init: RequestInit) => {
      calls.push({ url, auth: new Headers(init.headers).get("authorization") });
      return Response.json({ data: { object: "image", status: "ready", url: "https://img.logo.dev/assets/SEALED" } });
    }) as unknown as typeof fetch;
    const downloads: string[] = [];
    const logged: unknown[] = [];
    const original = { log: console.log, warn: console.warn, error: console.error };
    console.log = console.warn = console.error = (...args: unknown[]) => void logged.push(...args);
    try {
      const result = await logoFromLogoDev("grab.com", "sk_secret123", { request, get: imageGet(await logo(256), downloads) });
      assert.equal(result.found, true);
      assert.equal(calls[0].url, "https://api.logo.dev/v2/brands/logo?domain=grab.com");
      assert.equal(calls[0].auth, "Bearer sk_secret123");
      assert.match(downloads[0], /^https:\/\/img\.logo\.dev\/assets\/SEALED\?size=256&format=png$/);
      assert.ok(!downloads[0].includes("sk_secret123"));
      if (result.found) assert.ok(!result.sourceUrl.includes("SEALED") && !result.sourceUrl.includes("sk_"));
    } finally {
      Object.assign(console, original);
    }
    assert.ok(!JSON.stringify(logged).includes("sk_secret123"));
  });

  it("treats logo.dev's 'no logo' answers as no logo, and 'not indexed yet' as try later", async () => {
    const answer = (status: number, body: unknown = {}) =>
      (async () => Response.json(body, { status })) as unknown as typeof fetch;
    const get = imageGet(await logo(256));
    assert.deepEqual(await logoFromLogoDev("unknown.example", "sk_x", { request: answer(404, { data: { status: "not_found" } }), get }), {
      found: false,
      reason: "not_found",
    });
    assert.equal((await logoFromLogoDev("new.example", "sk_x", { request: answer(202), get })).found, false);
    assert.equal(((await logoFromLogoDev("new.example", "sk_x", { request: answer(202), get })) as any).retryable, true);
    const limited = (await logoFromLogoDev("x.example", "sk_x", { request: answer(429), get })) as any;
    assert.equal(limited.stopRun, true);
    // A generated placeholder (one flat colour) is no logo either.
    const placeholder = await logoFromLogoDev("x.example", "sk_x", {
      request: answer(200, { data: { status: "ready", url: "https://img.logo.dev/assets/M" } }),
      get: imageGet(await flat(256, "#7a7a7a")),
    });
    assert.deepEqual(placeholder, { found: false, reason: "placeholder" });
    // Only logo.dev's own download host is followed.
    const elsewhere = await logoFromLogoDev("x.example", "sk_x", {
      request: answer(200, { data: { status: "ready", url: "https://attacker.example/x.png" } }),
      get,
    });
    assert.equal(elsewhere.found, false);
  });

  it("ranks a site's icons: apple-touch-icon, the largest manifest or link icon, then favicon.ico", () => {
    const base = new URL("https://shop.example.com/");
    const { icons, manifest } = iconsInPage(
      `<head><link rel="icon" href="/f16.png" sizes="16x16"><link rel="icon" type="image/svg+xml" href="/logo.svg">
       <link rel='icon' href='/f192.png' sizes='192x192'><link rel="manifest" href="/site.webmanifest">
       <link rel="apple-touch-icon" href="/apple.png"></head>`,
      base,
    );
    assert.equal(manifest?.href, "https://shop.example.com/site.webmanifest");
    const fromManifest = iconsInManifest(
      { icons: [{ src: "/m512.png", sizes: "512x512" }, { src: "/mono.png", sizes: "1024x1024", purpose: "monochrome" }] },
      base,
    );
    const ranked = rankIcons([...icons, ...fromManifest], base).map((icon) => icon.url.pathname);
    assert.deepEqual(ranked, ["/apple.png", "/m512.png", "/f192.png", "/f16.png", "/apple-touch-icon.png", "/favicon.ico"]);
  });

  it("uses the site's icon when there is no key", async () => {
    const png = await logo(180);
    const get: SafeGet = async (url, { accept }) => {
      const href = String(url);
      if (accept === "html")
        return { url: new URL(href), contentType: "text/html", bytes: Buffer.from('<link rel="apple-touch-icon" href="/touch.png">') };
      if (href === "https://shop.example.com/touch.png") return { url: new URL(href), contentType: "image/png", bytes: png };
      throw new FetchRefused("not found", 404);
    };
    const request = (async () => {
      throw new Error("logo.dev must not be called without a key");
    }) as unknown as typeof fetch;
    const result = await findLogo("shop.example.com", { key: null, request, get });
    assert.equal(result.found, true);
    if (result.found) {
      assert.equal(result.source, "site");
      assert.equal(result.sourceUrl, "https://shop.example.com/touch.png");
    }
  });
});

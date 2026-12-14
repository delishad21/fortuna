import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { checkUrl, isPrivateAddress, publicOnlyLookup, safeGet, type Transport } from "./safe-fetch";

type Reply = { status: number; headers?: Record<string, string>; body?: Buffer | Buffer[] };

/** A stand-in for https.get answering from a table of URLs. */
function fakeTransport(replies: Record<string, Reply>, seen: Array<{ url: string; lookup: unknown }> = []) {
  return ((url: URL, options: { lookup?: unknown }, callback: (res: any) => void) => {
    seen.push({ url: url.href, lookup: options.lookup });
    const request = new EventEmitter() as EventEmitter & { destroy: (error?: Error) => void };
    request.destroy = (error) => error && request.emit("error", error);
    const reply = replies[url.href] ?? { status: 404 };
    const response = Object.assign(new PassThrough(), { statusCode: reply.status, headers: reply.headers ?? {} });
    setImmediate(() => {
      callback(response);
      for (const chunk of [reply.body ?? []].flat()) response.write(chunk);
      response.end();
    });
    return request;
  }) as unknown as Transport;
}

const bytes = (size: number) => Buffer.alloc(size, 1);

describe("site fetch guard", () => {
  it("knows private, loopback and reserved addresses", () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.50.7", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "224.0.0.1"])
      assert.equal(isPrivateAddress(address), true, address);
    for (const address of ["8.8.8.8", "104.16.1.1", "2606:4700::1111", "::ffff:8.8.8.8"])
      assert.equal(isPrivateAddress(address), false, address);
  });

  it("only fetches https URLs on public hosts", () => {
    assert.throws(() => checkUrl("http://grab.com/"), /Only https/);
    assert.throws(() => checkUrl("https://user:pw@grab.com/"), /credentials/);
    assert.throws(() => checkUrl("https://grab.com:8443/"), /standard https port/);
    assert.throws(() => checkUrl("https://127.0.0.1/"), /public/);
    assert.throws(() => checkUrl("https://[::1]/"), /public/);
    assert.throws(() => checkUrl("https://localhost/"), /public/);
    assert.throws(() => checkUrl("https://nas.local/"), /public/);
    assert.equal(checkUrl("https://grab.com/favicon.ico").hostname, "grab.com");
  });

  it("refuses a name that resolves to a private address", async () => {
    const error = await new Promise<Error | null>((resolve) =>
      publicOnlyLookup("localhost", {}, (err) => resolve(err)),
    );
    assert.match(String(error?.message), /isn't a public address/);
  });

  it("connects through the guarded lookup and checks every redirect", async () => {
    const seen: Array<{ url: string; lookup: unknown }> = [];
    const transport = fakeTransport(
      {
        "https://shop.example.com/": { status: 301, headers: { location: "https://www.shop.example.com/" } },
        "https://www.shop.example.com/": { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: Buffer.from("<html>") },
        "https://a.example.com/": { status: 302, headers: { location: "http://a.example.com/" } },
        "https://b.example.com/": { status: 302, headers: { location: "https://10.0.0.5/icon.png" } },
        "https://c.example.com/": { status: 302, headers: { location: "https://c.example.com/" } },
      },
      seen,
    );
    const page = await safeGet("https://shop.example.com/", { accept: "html", transport });
    assert.equal(page.url.href, "https://www.shop.example.com/");
    assert.ok(seen.every((entry) => entry.lookup === publicOnlyLookup));
    await assert.rejects(safeGet("https://a.example.com/", { accept: "html", transport }), /Only https/);
    await assert.rejects(safeGet("https://b.example.com/", { accept: "html", transport }), /public/);
    await assert.rejects(safeGet("https://c.example.com/", { accept: "html", transport }), /Too many redirects/);
  });

  it("takes only image content types for icons, and no SVG", async () => {
    const transport = fakeTransport({
      "https://x.example.com/icon": { status: 200, headers: { "content-type": "text/html" }, body: bytes(10) },
      "https://x.example.com/icon.svg": { status: 200, headers: { "content-type": "image/svg+xml" }, body: bytes(10) },
      "https://x.example.com/icon.png": { status: 200, headers: { "content-type": "image/png" }, body: bytes(10) },
    });
    await assert.rejects(safeGet("https://x.example.com/icon", { accept: "image", transport }), /sent text\/html/);
    await assert.rejects(safeGet("https://x.example.com/icon.svg", { accept: "image", transport }), /svg/);
    assert.equal((await safeGet("https://x.example.com/icon.png", { accept: "image", transport })).bytes.length, 10);
  });

  it("caps the size, by header or by what actually arrives", async () => {
    const transport = fakeTransport({
      "https://x.example.com/declared.png": { status: 200, headers: { "content-type": "image/png", "content-length": "600000" } },
      "https://x.example.com/streamed.png": { status: 200, headers: { "content-type": "image/png" }, body: [bytes(300000), bytes(300000)] },
      "https://x.example.com/page": { status: 200, headers: { "content-type": "text/html" }, body: [bytes(300000), bytes(300000)] },
    });
    await assert.rejects(safeGet("https://x.example.com/declared.png", { accept: "image", transport }), /more than 524288/);
    await assert.rejects(safeGet("https://x.example.com/streamed.png", { accept: "image", transport }), /more than 524288/);
    // A long page: its head is enough, so the start of it is kept.
    const page = await safeGet("https://x.example.com/page", { accept: "html", transport });
    assert.ok(page.bytes.length <= 524288);
  });
});

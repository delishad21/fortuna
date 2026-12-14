import sharp from "sharp";

/**
 * Turns a downloaded icon into the stored logo: a square PNG of LOGO_SIZE
 * pixels on a transparent background. Icons that are too small, blank, or
 * a single flat colour (a placeholder rather than a logo) are refused.
 */

export const LOGO_SIZE = 128;
/** Smaller icons look blurred at the sizes the apps show them. */
export const MIN_SOURCE_SIZE = 48;

export type LogoRejection = "not_an_image" | "too_small" | "blank" | "placeholder";

export class LogoRejected extends Error {
  constructor(readonly reason: LogoRejection) {
    super(`Logo rejected: ${reason}`);
  }
}

type IcoImage = { png: Buffer } | { rgba: Buffer; width: number; height: number };

/** A 32- or 24-bit BMP entry of a .ico file as RGBA (rows are stored bottom-up, BGRA). */
function decodeIcoBitmap(data: Buffer): IcoImage | null {
  if (data.length < 40 || data.readUInt32LE(0) < 40) return null;
  const width = data.readInt32LE(4);
  const height = Math.abs(data.readInt32LE(8)) / 2; // XOR bitmap and AND mask
  const bits = data.readUInt16LE(14);
  if (width <= 0 || height <= 0 || width > 512 || height > 512 || (bits !== 32 && bits !== 24)) return null;
  const header = data.readUInt32LE(0);
  const stride = Math.ceil((width * bits) / 32) * 4;
  const maskStride = Math.ceil(width / 32) * 4;
  if (header + stride * height > data.length) return null;
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = header + (height - 1 - y) * stride;
    const maskRow = header + stride * height + (height - 1 - y) * maskStride;
    for (let x = 0; x < width; x++) {
      const source = row + x * (bits / 8);
      const target = (y * width + x) * 4;
      rgba[target] = data[source + 2];
      rgba[target + 1] = data[source + 1];
      rgba[target + 2] = data[source];
      if (bits === 32) rgba[target + 3] = data[source + 3];
      else {
        const masked = maskRow + (x >> 3) < data.length && (data[maskRow + (x >> 3)] >> (7 - (x & 7))) & 1;
        rgba[target + 3] = masked ? 0 : 255;
      }
    }
  }
  // Old 32-bit icons leave alpha at 0 and use the AND mask instead.
  if (bits === 32 && !rgba.some((value, index) => index % 4 === 3 && value > 0))
    for (let y = 0; y < height; y++) {
      const maskRow = header + stride * height + (height - 1 - y) * maskStride;
      for (let x = 0; x < width; x++) {
        const masked = maskRow + (x >> 3) < data.length && (data[maskRow + (x >> 3)] >> (7 - (x & 7))) & 1;
        rgba[(y * width + x) * 4 + 3] = masked ? 0 : 255;
      }
    }
  return { rgba, width, height };
}

/** The largest image inside a .ico file (PNG, or a 24/32-bit bitmap), else null. */
export function largestIcoImage(bytes: Buffer): IcoImage | null {
  if (bytes.length < 6 || bytes.readUInt16LE(0) !== 0 || bytes.readUInt16LE(2) !== 1) return null;
  const count = bytes.readUInt16LE(4);
  const entries: Array<{ size: number; data: Buffer }> = [];
  for (let index = 0; index < Math.min(count, 64); index++) {
    const entry = 6 + index * 16;
    if (entry + 16 > bytes.length) break;
    const length = bytes.readUInt32LE(entry + 8);
    const offset = bytes.readUInt32LE(entry + 12);
    if (offset + length > bytes.length || length < 8) continue;
    entries.push({ size: bytes[entry] || 256, data: bytes.subarray(offset, offset + length) });
  }
  for (const { data } of entries.sort((a, b) => b.size - a.size)) {
    if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return { png: data };
    const bitmap = decodeIcoBitmap(data);
    if (bitmap) return bitmap;
  }
  return null;
}

function isIco(bytes: Buffer) {
  return bytes.length > 6 && bytes.readUInt16LE(0) === 0 && bytes.readUInt16LE(2) === 1;
}

/** Re-encodes an icon as the stored logo, or throws LogoRejected. */
export async function normaliseLogo(input: Buffer): Promise<Buffer> {
  let open: () => sharp.Sharp;
  if (isIco(input)) {
    const found = largestIcoImage(input);
    if (!found) throw new LogoRejected("not_an_image");
    open =
      "png" in found
        ? () => sharp(found.png, { limitInputPixels: 4096 * 4096 })
        : () => sharp(found.rgba, { raw: { width: found.width, height: found.height, channels: 4 } }).png();
  } else
    // limitInputPixels guards against decompression bombs; SVG isn't accepted.
    open = () => sharp(input, { limitInputPixels: 4096 * 4096, animated: false, failOn: "error" });
  let image: sharp.Sharp;
  let meta: sharp.Metadata;
  try {
    image = open();
    meta = await image.metadata();
  } catch {
    throw new LogoRejected("not_an_image");
  }
  if (!meta.format || !["png", "jpeg", "webp", "gif", "raw"].includes(meta.format) || !meta.width || !meta.height)
    throw new LogoRejected("not_an_image");
  if (Math.min(meta.width, meta.height) < MIN_SOURCE_SIZE) throw new LogoRejected("too_small");

  // Trim a transparent margin, but keep a logo's own coloured tile.
  const corner = await open().ensureAlpha().extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
  const prepared = image.ensureAlpha();
  if (corner[3] < 16) prepared.trim({ threshold: 4 });
  const square = await prepared
    .resize(LOGO_SIZE, LOGO_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()
    .catch(async () =>
      // trim() fails on an image that is all transparent.
      open().ensureAlpha().resize(LOGO_SIZE, LOGO_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(),
    );
  const verdict = await judgeLogo(square);
  if (verdict) throw new LogoRejected(verdict);
  return square;
}

/** Blank: (almost) nothing visible. Placeholder: a single flat colour. */
export async function judgeLogo(png: Buffer): Promise<"blank" | "placeholder" | null> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixels = info.width * info.height;
  let visible = 0;
  const colours = new Map<number, number>();
  for (let offset = 0; offset < data.length; offset += 4) {
    if (data[offset + 3] < 32) continue;
    visible++;
    // Bucket colours coarsely so anti-aliasing doesn't count as detail.
    const key = ((data[offset] >> 4) << 8) | ((data[offset + 1] >> 4) << 4) | (data[offset + 2] >> 4);
    colours.set(key, (colours.get(key) || 0) + 1);
  }
  if (visible < pixels * 0.02) return "blank";
  const counts = [...colours.values()].sort((a, b) => b - a);
  const dominant = counts[0] / visible;
  if (dominant > 0.995) return "placeholder";
  return null;
}

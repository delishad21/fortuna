// Makes every copy of the Fortuna logo from branding/fortuna.png. The phone
// app's icon keeps the full-size original (Expo builds the launcher icons and
// splash from it); the web gets files sized for where they show, so browsers
// download a few KB instead of 1.3 MB. The web imports them from
// frontend/src/assets/brand, so Next serves them at hashed, long-cached URLs.
import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = path.join(root, 'branding/fortuna.png');

let sharp;
try {
  // Next installs sharp with the web app.
  sharp = createRequire(path.join(root, 'frontend/package.json'))('sharp');
} catch {
  console.error('sharp not found: run `npm ci` in frontend/ first.');
  process.exit(1);
}

const targets = [
  { file: 'mobile/assets/icon.png', copy: true },
  { file: 'mobile/assets/favicon.png', make: (image) => image.resize(48, 48).png({ compressionLevel: 9 }) },
  // BrandMark shows it at up to 64 px, zoomed to 170%: 384 px stays sharp on 3x screens.
  { file: 'frontend/src/assets/brand/fortuna-mark.webp', make: (image) => image.resize(384, 384).webp({ quality: 90, effort: 6 }) },
  { file: 'frontend/src/assets/brand/icon.png', make: (image) => image.resize(192, 192).png({ compressionLevel: 9, adaptiveFiltering: true }) },
  // iOS fills transparency with black anyway; the logo's background is black.
  {
    file: 'frontend/src/assets/brand/apple-icon.png',
    make: (image) => image.resize(180, 180).flatten({ background: '#000000' }).png({ compressionLevel: 9, adaptiveFiltering: true }),
  },
];

for (const target of targets) {
  const destination = path.join(root, target.file);
  await mkdir(path.dirname(destination), { recursive: true });
  if (target.copy) await copyFile(source, destination);
  else await target.make(sharp(source)).toFile(destination);
}
console.log('Fortuna logo synchronized across web and mobile.');

#!/usr/bin/env node
// Bakes scanned fabric and paper height maps into the tileable relief maps the
// substrate pass samples (packages/app/public/textures/*.png), plus small lit
// previews for the texture picker (packages/app/public/texture-thumbs/*.jpg).
//
// Sources are CC0 photogrammetry scans (16-bit displacement PNGs):
//   Poly Haven  https://polyhaven.com/textures   rough_linen, hessian_380, hessian_230
//   ambientCG   https://ambientcg.com            Fabric036, Paper001
// Download the 1K PNG displacement maps into one folder and run:
//   node packages/tools/make-canvas-textures.mjs <folder>
//
// Each map keeps the thread-scale relief and loses the slow undulation of a
// cloth lying on a table (a stretched, primed canvas is flat): a high-pass
// with wrap-around blur so the tile still repeats seamlessly, then a
// percentile stretch to 0..255.
import { mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const SCANS = [
  { id: 'scan-linen-raw', file: 'rough_linen_disp_1k.png', highpass: 18 },
  { id: 'scan-linen-fine', file: 'Fabric036_1K-PNG_Displacement.png', highpass: 14 },
  { id: 'scan-canvas-heavy', file: 'hessian_380_disp_1k.png', highpass: 22 },
  { id: 'scan-burlap', file: 'hessian_230_disp_1k.png', highpass: 30 },
  { id: 'scan-paper', file: 'Paper001_1K-PNG_Displacement.png', highpass: 24 },
];

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'app', 'public', 'textures');
const src = process.argv[2];
if (!src) {
  console.error('usage: make-canvas-textures.mjs <folder with the displacement PNGs>');
  process.exit(1);
}
mkdirSync(out, { recursive: true });

/** Box blur with wrap-around along one axis (stride 1 = rows, stride w = columns). */
function boxWrap(a, w, h, r, horizontal) {
  const o = new Float32Array(a.length);
  const n = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const k = 2 * r + 1;
  for (let l = 0; l < lines; l++) {
    const at = (i) => {
      const j = ((i % n) + n) % n;
      return horizontal ? a[l * w + j] : a[j * w + l];
    };
    let s = 0;
    for (let i = -r; i <= r; i++) s += at(i);
    for (let i = 0; i < n; i++) {
      if (horizontal) o[l * w + i] = s / k;
      else o[i * w + l] = s / k;
      s += at(i + r + 1) - at(i - r);
    }
  }
  return o;
}

/** Approximate Gaussian of the given sigma: three wrap-around box passes per axis. */
function blurWrap(a, w, h, sigma) {
  const r = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2));
  let b = a;
  for (let i = 0; i < 3; i++) b = boxWrap(b, w, h, r, true);
  for (let i = 0; i < 3; i++) b = boxWrap(b, w, h, r, false);
  return b;
}

/** Dominant thread period (px) along one axis, from the autocorrelation of the high-passed map. */
function period(a, w, h, horizontal) {
  let best = 0;
  let bestLag = 0;
  let prev = Infinity;
  let falling = true;
  for (let lag = 1; lag < 40; lag++) {
    let s = 0;
    for (let y = 0; y < h; y += 2)
      for (let x = 0; x < w; x += 2) {
        const x2 = horizontal ? (x + lag) % w : x;
        const y2 = horizontal ? y : (y + lag) % h;
        s += a[y * w + x] * a[y2 * w + x2];
      }
    if (falling && s > prev) falling = false;
    if (!falling && s > best) {
      best = s;
      bestLag = lag;
    }
    if (!falling && s < prev && bestLag) break;
    prev = s;
  }
  return bestLag;
}

for (const scan of SCANS) {
  const path = join(src, scan.file);
  if (!existsSync(path)) {
    console.warn(`skip ${scan.id}: ${scan.file} not found`);
    continue;
  }
  const { data, info } = await sharp(path)
    .greyscale()
    .raw({ depth: 'ushort' })
    .toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const px = new Uint16Array(data.buffer, data.byteOffset, w * h);
  const a = new Float32Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = px[i] / 65535;
  const low = blurWrap(a, w, h, scan.highpass);
  for (let i = 0; i < a.length; i++) a[i] -= low[i];
  const sorted = Float32Array.from(a).sort();
  const lo = sorted[Math.floor(sorted.length * 0.005)];
  const hi = sorted[Math.floor(sorted.length * 0.995)];
  const g = Buffer.alloc(w * h);
  for (let i = 0; i < a.length; i++)
    g[i] = Math.max(0, Math.min(255, Math.round(((a[i] - lo) / (hi - lo)) * 255)));
  await sharp(g, { raw: { width: w, height: h, channels: 1 } })
    .png({ compressionLevel: 9 })
    .toFile(join(out, `${scan.id}.png`));
  await thumbnail(scan, g, w, h);
  console.log(
    `${scan.id}: ${w}×${h}, thread period ≈ ${period(a, w, h, true)} × ${period(a, w, h, false)} px`,
  );
}

/**
 * A small lit preview for the texture picker (public/texture-thumbs, precached):
 * a 1:1 crop shaded by a lamp at the upper left, in grey so the UI can tint
 * it with the ground colour (multiply).
 */
async function thumbnail(scan, g, w, h) {
  const n = 160;
  const shade = Buffer.alloc(n * n);
  const at = (x, y) => g[((y + h) % h) * w + ((x + w) % w)] / 255;
  const lx = -0.55;
  const ly = -0.55;
  const lz = 0.63;
  const depth = scan.id === 'scan-paper' ? 2.5 : 4;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * depth;
      const dy = (at(x, y + 1) - at(x, y - 1)) * depth;
      const len = Math.hypot(dx, dy, 1);
      const lambert = Math.max(0, (-dx * lx - dy * ly + lz) / len);
      shade[y * n + x] = Math.round(Math.min(1, 0.35 + 0.75 * lambert) * 255);
    }
  const dir = join(here, '..', 'app', 'public', 'texture-thumbs');
  mkdirSync(dir, { recursive: true });
  await sharp(shade, { raw: { width: n, height: n, channels: 1 } })
    .jpeg({ quality: 82 })
    .toFile(join(dir, `${scan.id}.jpg`));
}

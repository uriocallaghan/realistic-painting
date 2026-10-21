#!/usr/bin/env node
// Generates the PWA icon set from a single SVG with sharp.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'app', 'public', 'icons');
mkdirSync(out, { recursive: true });

// A charcoal tile with one loaded, slightly impasto brushstroke.
const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#f6cf3a"/>
      <stop offset="0.55" stop-color="#e9b31a"/>
      <stop offset="1" stop-color="#c98d12"/>
    </linearGradient>
    <linearGradient id="s" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity="0.35"/>
      <stop offset="0.5" stop-color="#fff" stop-opacity="0"/>
      <stop offset="1" stop-color="#000" stop-opacity="0.35"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${pad ? 0 : 112}" fill="#1b1b1d"/>
  <g transform="translate(${pad} ${pad}) scale(${(512 - 2 * pad) / 512})">
    <path d="M86 318 C 150 250, 210 236, 262 262 S 380 318, 430 214" fill="none" stroke="#0d0d0e" stroke-width="112" stroke-linecap="round" opacity="0.55"/>
    <path d="M86 310 C 150 242, 210 228, 262 254 S 380 310, 430 206" fill="none" stroke="url(#g)" stroke-width="104" stroke-linecap="round"/>
    <path d="M86 310 C 150 242, 210 228, 262 254 S 380 310, 430 206" fill="none" stroke="url(#s)" stroke-width="104" stroke-linecap="round"/>
    <g stroke="#9a6a08" stroke-opacity="0.45" stroke-width="3" fill="none" stroke-linecap="round">
      <path d="M96 292 C 160 226, 214 214, 266 240 S 376 294, 420 196"/>
      <path d="M100 330 C 160 262, 214 250, 266 276 S 376 332, 428 232"/>
      <path d="M90 348 C 154 280, 214 266, 266 292 S 380 348, 436 250"/>
    </g>
    <g stroke="#fff3c2" stroke-opacity="0.5" stroke-width="2.5" fill="none" stroke-linecap="round">
      <path d="M94 276 C 158 210, 214 200, 266 226 S 376 280, 418 180"/>
      <path d="M92 300 C 156 234, 212 222, 264 248 S 378 300, 424 212"/>
    </g>
  </g>
</svg>`;

writeFileSync(join(out, 'icon.svg'), svg(0));
const jobs = [
  ['icon-192.png', 192, 0],
  ['icon-512.png', 512, 0],
  ['icon-512-maskable.png', 512, 56],
  ['apple-touch-icon.png', 180, 0],
  ['favicon-32.png', 32, 0],
];
for (const [name, size, pad] of jobs) {
  await sharp(Buffer.from(svg(pad)))
    .resize(size, size)
    .png()
    .toFile(join(out, name));
  console.log('wrote', name);
}

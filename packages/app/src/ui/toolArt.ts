import { useSyncExternalStore } from 'react';

/**
 * The tool drawings are vector radiographs with blur filters: lovely, but slow to draw, and a browser draws them
 * again whenever the box opens, rises or a tool moves (Safari most of all). So each drawing is turned into a
 * bitmap once, at the exact device size it is shown at, in idle time, and the picker only ever shows bitmaps.
 * Nothing here knows the tools: a new SVG in `public/tools/` is picked up as it is.
 */

export const toolSrc = (id: string) => `${import.meta.env.BASE_URL}tools/${id}.svg`;

/** Every drawing is 60 × 300 mm. */
const ART_W = 60;
const ART_H = 300;

type Raster = { key: string; url: string; mask?: string; img: HTMLImageElement };

/**
 * Where a tool holds its colour: `from` to `to` mm down its frame. A brush is loaded at the tips, the paint
 * thinning out towards the ferrule; a stick (`solid`) is the colour all through, up to its wrapper.
 */
export type Load = { from: number; to: number; solid?: boolean };

/**
 * A drawing as shown: `src` is the tool, `mask` where the colour lies on it. The colour itself is CSS on top
 * (see `.toolart`), so a new colour is drawn at once, with no bitmap to make.
 */
export type Art = { src: string; mask?: string };

/**
 * The latest bitmap of each drawing and crop, whatever its size. The dock's button and the box crop the same
 * drawing differently, so each keeps its own.
 */
const rasters = new Map<string, Raster>();
const svgs = new Map<string, Promise<HTMLImageElement>>();
/** Bitmaps still to make, most wanted first. */
const queue: {
  id: string;
  family: string;
  key: string;
  w: number;
  h: number;
  crop: number;
  load?: Load;
}[] = [];
const pending = new Set<string>();
const failed = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let running = false;

const dpr = () => Math.min(3, window.devicePixelRatio || 1);

function svg(id: string) {
  let p = svgs.get(id);
  if (!p) {
    p = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = toolSrc(id);
    });
    svgs.set(id, p);
  }
  return p;
}

// Safari has no requestIdleCallback.
const idle = (fn: () => void) =>
  typeof window.requestIdleCallback === 'function'
    ? window.requestIdleCallback(fn, { timeout: 120 })
    : setTimeout(fn, 16);

async function make(job: (typeof queue)[number]) {
  const img = await svg(job.id);
  const c = document.createElement('canvas');
  c.width = job.w;
  c.height = job.h;
  const g = c.getContext('2d');
  if (!g) throw new Error('no 2d context');
  // Only the part of the drawing that can be seen: the rest of the handle is behind the dock.
  g.drawImage(img, 0, 0, job.w, (job.h * ART_H) / job.crop);
  const m = job.load ? splitLoad(g, job.w, job.h / job.crop, job.load) : null;
  const url = await blobUrl(c);
  const mask = m ? await blobUrl(m) : undefined;
  const out = new Image();
  out.src = url;
  // Decoded ahead so it swaps in without a blank frame; but a browser that holds the decode back (a background
  // tab) must not stall the whole queue.
  await Promise.race([out.decode().catch(() => undefined), new Promise((r) => setTimeout(r, 250))]);
  const old = rasters.get(job.family);
  rasters.set(job.family, { key: job.key, url, mask, img: out });
  if (old) {
    URL.revokeObjectURL(old.url);
    if (old.mask) URL.revokeObjectURL(old.mask);
  }
}

async function blobUrl(c: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('no blob');
  return URL.createObjectURL(blob);
}

/**
 * Splits the loaded part of the drawing into what stays whatever the colour, left in `g`, and a mask of how much
 * of the colour shows, returned. The film's density (its alpha) stays the drawing's, denser where the paint sits;
 * the brightest parts keep a glint, so a dark colour still reads on the film.
 *
 * With paint colour C, the loaded pixel is, premultiplied, at·(B(1−k) + k·g) + at·k(1−g)·C: a part without C and
 * a part that is C times a mask M. So the base keeps alpha at − M, the mask is M, and the two added together
 * (`mix-blend-mode: plus-lighter`) give the loaded tool exactly, in any colour.
 */
function splitLoad(g: CanvasRenderingContext2D, w: number, pxPerMm: number, t: Load) {
  const mask = document.createElement('canvas');
  mask.width = w;
  mask.height = g.canvas.height;
  const y0 = Math.max(0, Math.floor(t.from * pxPerMm));
  const y1 = Math.min(g.canvas.height, Math.ceil(t.to * pxPerMm));
  if (y1 <= y0) return mask;
  const mg = mask.getContext('2d');
  if (!mg) throw new Error('no 2d context');
  const data = g.getImageData(0, y0, w, y1 - y0);
  const md = mg.createImageData(w, y1 - y0);
  const d = data.data;
  const m = md.data;
  // A brush is full for its first 60%, then thins to nothing at the ferrule; a stick fades only over its last mm.
  const full = t.solid ? y1 - 1.5 * pxPerMm : y0 + 0.6 * (y1 - y0);
  for (let y = y0; y < y1; y++) {
    const k = y < full ? 1 : 1 - (y - full) / (y1 - full);
    for (let x = 0, i = (y - y0) * w * 4; x < w; x++, i += 4) {
      const a = d[i + 3]! / 255;
      if (a === 0) continue;
      const glint = 0.18 * a * a;
      // Paint fills the gaps between the hairs: the denser the film already was, the more it closes up.
      const at = 1 - Math.pow(1 - a, 1 + 2.5 * k);
      const cover = at * k * (1 - glint);
      const rest = at - cover;
      for (let c = 0; c < 3; c++) {
        d[i + c] = rest > 0 ? (255 * at * ((d[i + c]! / 255) * (1 - k) + k * glint)) / rest : 0;
      }
      d[i + 3] = 255 * rest;
      m[i] = m[i + 1] = m[i + 2] = 255;
      m[i + 3] = 255 * cover;
    }
  }
  g.putImageData(data, 0, y0);
  mg.putImageData(md, 0, y0);
  return mask;
}

function pump() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = true;
  idle(() => {
    make(job)
      .catch(() => failed.add(job.id))
      .finally(() => {
        pending.delete(job.key);
        running = false;
        version++;
        for (const l of listeners) l();
        pump();
      });
  });
}

/**
 * A drawing shown `cssW` px wide, of which only the top `cropMm` mm can be seen, with the mask of its `load` if
 * given. Returns its bitmap; until that is made, a bitmap of it at another size, and failing that the SVG itself.
 */
export function toolArt(
  id: string,
  cssW: number,
  cropMm: number,
  urgent = false,
  load?: Load,
): Art {
  const crop = cropOf(cropMm);
  const w = Math.max(1, Math.round(cssW * dpr()));
  const h = Math.max(1, Math.round((w * crop) / ART_W));
  const family = `${id}#${crop}`;
  // A new size makes a new bitmap, but the old one stands in until it is ready.
  const key = `${family}@${w}`;
  const have = rasters.get(family);
  if (have?.key !== key && !failed.has(id)) {
    if (!pending.has(key)) {
      // A bitmap of this drawing at a size since changed is no longer wanted.
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i]!.family === family) pending.delete(queue.splice(i, 1)[0]!.key);
      }
      pending.add(key);
      const job = { id, family, key, w, h, crop, load };
      if (urgent) queue.unshift(job);
      else queue.push(job);
      pump();
    } else if (urgent) {
      const i = queue.findIndex((j) => j.key === key);
      if (i > 0) queue.unshift(...queue.splice(i, 1));
    }
  }
  return have ? { src: have.url, mask: have.mask } : { src: toolSrc(id) };
}

/** Crops come in 10 mm steps, so a slightly different dock reuses the bitmap it has while a sharper one is made. */
const cropOf = (mm: number) => Math.min(ART_H, Math.max(10, Math.ceil(mm / 10) * 10));

/** How tall, in CSS px, the cropped drawing of `toolArt` is. */
export const artHeight = (cssW: number, cropMm: number) => (cssW * cropOf(cropMm)) / ART_W;

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Re-renders whenever a bitmap is ready. */
export const useToolArt = () => useSyncExternalStore(subscribe, () => version);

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

type Raster = { key: string; url: string; img: HTMLImageElement };

/**
 * The latest bitmap of each drawing and crop, whatever its size. The dock's button and the box crop the same
 * drawing differently, so each keeps its own.
 */
const rasters = new Map<string, Raster>();
const svgs = new Map<string, Promise<HTMLImageElement>>();
/** Bitmaps still to make, most wanted first. */
const queue: { id: string; family: string; key: string; w: number; h: number; crop: number }[] = [];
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
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('no blob');
  const url = URL.createObjectURL(blob);
  const out = new Image();
  out.src = url;
  await out.decode().catch(() => undefined);
  const old = rasters.get(job.family);
  rasters.set(job.family, { key: job.key, url, img: out });
  if (old) URL.revokeObjectURL(old.url);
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
 * A drawing shown `cssW` px wide, of which only the top `cropMm` mm can be seen. Returns its bitmap; until that is
 * made, a bitmap of it at another size, and failing that the SVG itself.
 */
export function toolArt(id: string, cssW: number, cropMm: number, urgent = false): string {
  const crop = cropOf(cropMm);
  const w = Math.max(1, Math.round(cssW * dpr()));
  const h = Math.max(1, Math.round((w * crop) / ART_W));
  const family = `${id}#${crop}`;
  const key = `${family}@${w}`;
  const have = rasters.get(family);
  if (have?.key !== key && !failed.has(id)) {
    if (!pending.has(key)) {
      pending.add(key);
      const job = { id, family, key, w, h, crop };
      if (urgent) queue.unshift(job);
      else queue.push(job);
      pump();
    } else if (urgent) {
      const i = queue.findIndex((j) => j.key === key);
      if (i > 0) queue.unshift(...queue.splice(i, 1));
    }
  }
  return have?.url ?? toolSrc(id);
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

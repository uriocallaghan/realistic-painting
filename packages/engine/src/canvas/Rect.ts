export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function clampRect(r: Rect, width: number, height: number): Rect {
  const x0 = Math.max(0, Math.floor(r.x));
  const y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(width, Math.ceil(r.x + r.w));
  const y1 = Math.min(height, Math.ceil(r.y + r.h));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

export function expandRect(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 };
}

export function unionRect(a: Rect | null, b: Rect): Rect {
  if (!a) return { ...b };
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The overlap of two rects, or null when they do not meet. */
export function intersectRect(a: Rect, b: Rect): Rect | null {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

export function rectIsEmpty(r: Rect): boolean {
  return r.w <= 0 || r.h <= 0;
}

/** Tile indices (row-major, `tileSize` px) covered by a rect. */
export function tilesInRect(
  r: Rect,
  tileSize: number,
  tilesPerRow: number,
  tileRows: number,
): number[] {
  const out: number[] = [];
  if (rectIsEmpty(r)) return out;
  const tx0 = Math.max(0, Math.floor(r.x / tileSize));
  const ty0 = Math.max(0, Math.floor(r.y / tileSize));
  const tx1 = Math.min(tilesPerRow - 1, Math.floor((r.x + r.w - 1) / tileSize));
  const ty1 = Math.min(tileRows - 1, Math.floor((r.y + r.h - 1) / tileSize));
  for (let ty = ty0; ty <= ty1; ty++)
    for (let tx = tx0; tx <= tx1; tx++) out.push(ty * tilesPerRow + tx);
  return out;
}

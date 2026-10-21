import type { ViewTransform } from '@linseed/engine';

export interface Pt {
  x: number;
  y: number;
}

/**
 * Compose a two-finger gesture onto a view: the pair (p1,p2) at gesture start
 * moved to (q1,q2). The canvas point under the start midpoint ends under the
 * current midpoint, scaled by the finger distance ratio and rotated by the
 * finger angle delta. Pure, so it can be unit tested.
 */
export function composeGesture(
  view: ViewTransform,
  p1: Pt,
  p2: Pt,
  q1: Pt,
  q2: Pt,
  scaleRange: [number, number] = [0.05, 32],
): ViewTransform {
  const d0 = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
  const d1 = Math.hypot(q2.x - q1.x, q2.y - q1.y) || 1;
  const ds = d1 / d0;
  const a0 = Math.atan2(p2.y - p1.y, p2.x - p1.x);
  const a1 = Math.atan2(q2.y - q1.y, q2.x - q1.x);
  const dth = a1 - a0;
  const mp = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  const mq = { x: (q1.x + q2.x) / 2, y: (q1.y + q2.y) / 2 };
  const scale = Math.min(scaleRange[1], Math.max(scaleRange[0], view.scale * ds));
  const k = scale / view.scale;
  const vx = view.tx - mp.x;
  const vy = view.ty - mp.y;
  const c = Math.cos(dth);
  const s = Math.sin(dth);
  return {
    scale,
    rotation: view.rotation + dth,
    tx: mq.x + k * (c * vx - s * vy),
    ty: mq.y + k * (s * vx + c * vy),
  };
}

/** Zoom about a screen point. */
export function zoomAbout(
  view: ViewTransform,
  sx: number,
  sy: number,
  factor: number,
  scaleRange: [number, number] = [0.05, 32],
): ViewTransform {
  const scale = Math.min(scaleRange[1], Math.max(scaleRange[0], view.scale * factor));
  const k = scale / view.scale;
  return { ...view, scale, tx: sx + k * (view.tx - sx), ty: sy + k * (view.ty - sy) };
}

/** Rotate about a screen point. */
export function rotateAbout(
  view: ViewTransform,
  sx: number,
  sy: number,
  dth: number,
): ViewTransform {
  const c = Math.cos(dth);
  const s = Math.sin(dth);
  const vx = view.tx - sx;
  const vy = view.ty - sy;
  return {
    ...view,
    rotation: view.rotation + dth,
    tx: sx + c * vx - s * vy,
    ty: sy + s * vx + c * vy,
  };
}

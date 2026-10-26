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

const QUARTER_TURN = Math.PI / 2;

/**
 * Stick the rotation to a quarter turn when it is within `tol` radians of one,
 * pivoting about a screen point. Because a two-finger gesture is composed from
 * its start every frame, the snap is stateless: an upright canvas stays upright
 * through the wobble of a pinch, and rotating through 0° / 90° "catches".
 */
export function snapRotation(
  view: ViewTransform,
  sx: number,
  sy: number,
  tol = (4 * Math.PI) / 180,
): ViewTransform {
  const nearest = Math.round(view.rotation / QUARTER_TURN) * QUARTER_TURN;
  const off = nearest - view.rotation;
  if (off === 0 || Math.abs(off) > tol) return view;
  return rotateAbout(view, sx, sy, off);
}

export interface ViewBounds {
  /** canvas size in canvas pixels */
  cw: number;
  ch: number;
  /** drawing surface size in device pixels */
  sw: number;
  sh: number;
}

/**
 * Keep the canvas reachable: the centre of the screen must stay over the canvas
 * (plus a margin of a quarter of the screen), whatever the zoom or rotation.
 * Returns the same object when no change is needed.
 */
export function clampToCanvas(view: ViewTransform, b: ViewBounds): ViewTransform {
  const c = Math.cos(view.rotation);
  const s = Math.sin(view.rotation);
  // The canvas point under the screen centre: M⁻¹ · (centre − t), M = scale·R.
  const dx = b.sw / 2 - view.tx;
  const dy = b.sh / 2 - view.ty;
  const px = (c * dx + s * dy) / view.scale;
  const py = (-s * dx + c * dy) / view.scale;
  const m = (0.25 * Math.min(b.sw, b.sh)) / view.scale;
  const qx = Math.min(b.cw + m, Math.max(-m, px));
  const qy = Math.min(b.ch + m, Math.max(-m, py));
  if (qx === px && qy === py) return view;
  return {
    ...view,
    tx: b.sw / 2 - view.scale * (c * qx - s * qy),
    ty: b.sh / 2 - view.scale * (s * qx + c * qy),
  };
}

const TAU = Math.PI * 2;

/** Blend two views: scale geometrically, rotation along the short way round. */
export function lerpView(a: ViewTransform, b: ViewTransform, k: number): ViewTransform {
  let dr = (b.rotation - a.rotation) % TAU;
  if (dr > Math.PI) dr -= TAU;
  else if (dr < -Math.PI) dr += TAU;
  return {
    scale: a.scale * Math.pow(b.scale / a.scale, k),
    rotation: a.rotation + dr * k,
    tx: a.tx + (b.tx - a.tx) * k,
    ty: a.ty + (b.ty - a.ty) * k,
  };
}

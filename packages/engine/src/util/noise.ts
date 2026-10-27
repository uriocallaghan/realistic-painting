/** common.wgsl hash21 and vnoise, for the CPU twins. */

const fract = (x: number) => x - Math.floor(x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function hash21(x: number, y: number): number {
  let qx = fract(x * 123.34);
  let qy = fract(y * 456.21);
  const d = qx * (qx + 45.32) + qy * (qy + 45.32);
  qx += d;
  qy += d;
  return fract(qx * qy);
}

export function vnoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy);
  const b = hash21(ix + 1, iy);
  const c = hash21(ix, iy + 1);
  const d = hash21(ix + 1, iy + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

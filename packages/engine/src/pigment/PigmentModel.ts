/**
 * Pigment mixing behind a replaceable interface.
 *
 * Every model has a TypeScript implementation (the reference, unit tested) and
 * an equivalent WGSL fragment that is prepended to the shaders that mix or
 * shade paint. The conformance test asserts both agree.
 *
 * Paint colour is stored as *linear reflectance* per RGB channel (0..1).
 * This is already a simplification: real pigments are spectral, and real
 * mixing depends on absorption (K) and scattering (S) separately.
 */

import kmLiteWgsl from '../shaders/pigment_km_lite.wgsl?raw';
import rgbLiteWgsl from '../shaders/pigment_rgb_lite.wgsl?raw';

export type RGB = readonly [number, number, number];

export interface PigmentModel {
  readonly id: 'km-lite' | 'rgb-lite';
  readonly label: string;
  /** Mass-weighted mix of two paints. */
  mix(a: RGB, wa: number, b: RGB, wb: number): RGB;
  /** WGSL source defining `fn pig_mix(a: vec3f, wa: f32, b: vec3f, wb: f32) -> vec3f`. */
  readonly wgsl: string;
  /** Honest notes about what this model gets wrong. */
  readonly limitations: readonly string[];
}

const R_MIN = 0.004;
const R_MAX = 0.996;
const clampR = (r: number) => Math.min(R_MAX, Math.max(R_MIN, r));

/** Kubelka–Munk ratio K/S from reflectance of an opaque layer. */
export function ksFromReflectance(r: number): number {
  const rc = clampR(r);
  return ((1 - rc) * (1 - rc)) / (2 * rc);
}

/** Reflectance of an opaque layer from K/S. */
export function reflectanceFromKs(ks: number): number {
  return clampR(1 + ks - Math.sqrt(ks * ks + 2 * ks));
}

/**
 * `km-lite`: single-constant Kubelka–Munk.
 *
 * [ESTABLISHED] K/S of a mixture is the concentration-weighted sum of the
 * components' K/S (Duncan's law) — the standard subtractive mixing model used
 * in paint formulation and in Curtis et al. 1997 / Baxter et al. 2004 (IMPaSTo).
 * [APPROXIMATION] we assume unit scattering for every pigment and work on
 * three RGB bands instead of a spectrum, so e.g. the greens from yellow+blue
 * are plausible but not spectrally accurate. Replace with a two-plane K & S
 * model (per pigment) when the palette gets measured data.
 */
export const kmLite: PigmentModel = {
  id: 'km-lite',
  label: 'Kubelka–Munk (single constant)',
  mix(a, wa, b, wb) {
    const total = wa + wb;
    if (total <= 0) return a;
    const fa = wa / total;
    const fb = wb / total;
    const out: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const ks = fa * ksFromReflectance(a[i]!) + fb * ksFromReflectance(b[i]!);
      out[i] = reflectanceFromKs(ks);
    }
    return out;
  },
  wgsl: kmLiteWgsl,
  limitations: [
    'Three RGB bands instead of a reflectance spectrum.',
    'Unit scattering assumed for all pigments (no per-pigment K and S).',
    'No layer thickness term: every mix is treated as an opaque film.',
  ],
};

/** `rgb-lite`: plain mass-weighted linear interpolation. Kept for A/B comparison only. */
export const rgbLite: PigmentModel = {
  id: 'rgb-lite',
  label: 'Linear RGB average',
  mix(a, wa, b, wb) {
    const total = wa + wb;
    if (total <= 0) return a;
    const fb = wb / total;
    return [a[0] + (b[0] - a[0]) * fb, a[1] + (b[1] - a[1]) * fb, a[2] + (b[2] - a[2]) * fb];
  },
  wgsl: rgbLiteWgsl,
  limitations: ['Additive averaging: yellow + blue gives grey, not green. Not physical.'],
};

export const pigmentModels: Record<PigmentModel['id'], PigmentModel> = {
  'km-lite': kmLite,
  'rgb-lite': rgbLite,
};

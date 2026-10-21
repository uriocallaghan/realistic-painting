import { describe, expect, it } from 'vitest';
import {
  kmLite,
  rgbLite,
  ksFromReflectance,
  reflectanceFromKs,
  PALETTE,
  pigmentById,
  composeShader,
} from '@linseed/engine';

const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

describe('km-lite pigment mixing', () => {
  it('K/S round-trips', () => {
    for (const r of [0.01, 0.1, 0.5, 0.9, 0.99])
      expect(reflectanceFromKs(ksFromReflectance(r))).toBeCloseTo(r, 6);
  });

  it('yellow + blue makes a green (subtractive), not a grey', () => {
    const y = pigmentById('cadmium-yellow').reflectance;
    const b = pigmentById('ultramarine-blue').reflectance;
    const km = kmLite.mix(y, 1, b, 1);
    const rgb = rgbLite.mix(y, 1, b, 1);
    // Green channel dominates in the KM mix.
    expect(km[1]).toBeGreaterThan(km[0]);
    expect(km[1]).toBeGreaterThan(km[2]);
    // KM is darker than the linear average (subtractive behaviour).
    expect(lum(km)).toBeLessThan(lum(rgb));
  });

  it('white lightens non-linearly: a little white has a big effect on a dark colour', () => {
    const w = pigmentById('titanium-white').reflectance;
    const k = pigmentById('ivory-black').reflectance;
    const quarter = kmLite.mix(k, 3, w, 1);
    const half = kmLite.mix(k, 1, w, 1);
    expect(lum(quarter)).toBeGreaterThan(lum(k));
    expect(lum(half)).toBeGreaterThan(lum(quarter));
    // Dark pigment dominates: 50/50 black+white is far darker than mid grey.
    expect(lum(half)).toBeLessThan(0.25);
  });

  it('is idempotent and symmetric', () => {
    const a = pigmentById('viridian').reflectance;
    const b = pigmentById('cadmium-red').reflectance;
    expect(kmLite.mix(a, 1, a, 1).map((v) => +v.toFixed(5))).toEqual(a.map((v) => +v.toFixed(5)));
    expect(kmLite.mix(a, 2, b, 3)).toEqual(kmLite.mix(b, 3, a, 2));
    expect(kmLite.mix(a, 0, b, 0)).toEqual(a);
  });

  it('every palette entry is a valid linear reflectance', () => {
    for (const p of PALETTE) {
      for (const c of p.reflectance) {
        expect(c).toBeGreaterThan(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    }
  });

  it('every pigment-mixing shader composes with both models', () => {
    for (const name of ['bristle_load', 'deposit', 'displace', 'mixwet'] as const) {
      expect(composeShader(name, kmLite.wgsl)).toContain('fn pig_mix');
      expect(composeShader(name, rgbLite.wgsl)).toContain('fn pig_mix');
      expect(() => composeShader(name)).toThrow();
    }
    expect(composeShader('render')).toContain('fs_main');
  });
});

import { describe, expect, it } from 'vitest';
import {
  ALL_PIGMENTS,
  PALETTES,
  customPigmentId,
  PALETTE_SOURCES,
  paletteOfPigment,
  pigmentById,
  pigmentHex,
  vary1,
  withEdits,
} from '@linseed/engine';

const channels = (hex: string) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

describe('palettes', () => {
  it('has the studio palette plus the reference palettes, each with its own name', () => {
    expect(PALETTES).toHaveLength(46);
    const names = PALETTES.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    // The first eight keep their colours, so older paintings still find them.
    expect(PALETTE_SOURCES.slice(0, 8).map((s) => s.hex.length)).toEqual([
      12, 9, 9, 10, 4, 6, 7, 6,
    ]);
    // Every palette fits the dock.
    for (const s of PALETTE_SOURCES) expect(s.hex.length).toBeLessThanOrEqual(12);
  });

  it('gives every pigment a unique, stable id that resolves back to its palette', () => {
    const ids = ALL_PIGMENTS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const pal of PALETTES)
      for (const pig of pal.pigments) {
        expect(pigmentById(pig.id)).toBe(pig);
        expect(paletteOfPigment(pig.id)).toBe(pal);
      }
    // Paintings made before palettes existed still resolve.
    expect(pigmentById('cadmium-yellow').name).toBe('Cadmium Yellow');
  });

  it('moves every reference colour by about 1 % per channel, never copying it', () => {
    for (const src of PALETTE_SOURCES)
      src.hex.forEach((h, i) => {
        const varied = vary1(h, i);
        expect(varied.toLowerCase()).not.toBe(h.toLowerCase());
        const a = channels(h);
        const b = channels(varied);
        for (let k = 0; k < 3; k++) {
          const d = Math.abs(a[k]! - b[k]!);
          expect(d).toBeGreaterThanOrEqual(1);
          expect(d).toBeLessThanOrEqual(Math.max(1, Math.round(a[k]! * 0.01)));
        }
      });
  });

  it('renders each swatch as its varied colour (what you pick is what you see)', () => {
    const riso = PALETTES.find((p) => p.id === 'riso')!;
    PALETTE_SOURCES[0]!.hex.forEach((h, i) => {
      const shown = channels(pigmentHex(riso.pigments[i]!));
      const want = channels(vary1(h, i));
      for (let k = 0; k < 3; k++) expect(Math.abs(shown[k]! - want[k]!)).toBeLessThanOrEqual(1);
    });
  });

  it('derives plausible paint properties from the colour', () => {
    for (const pig of ALL_PIGMENTS) {
      expect(pig.hiding).toBeGreaterThan(0.3);
      expect(pig.hiding).toBeLessThan(2.7);
      expect(pig.strength).toBeGreaterThan(0.3);
      expect(pig.strength).toBeLessThanOrEqual(2);
    }
  });

  it('decodes a hand-mixed colour from its id alone, so replays need no saved state', () => {
    const id = customPigmentId('#3A7BC8');
    expect(id).toBe('c-3a7bc8');
    const pig = pigmentById(id);
    expect(pig.id).toBe(id);
    expect(pigmentById(id)).toBe(pig);
    expect(pigmentHex(pig)).toBe('#3a7bc8');
    expect(paletteOfPigment(id)).toBeUndefined();
  });

  it('repaints only the edited slots of a palette', () => {
    const riso = PALETTES.find((p) => p.id === 'riso')!;
    expect(withEdits(riso, {})).toBe(riso);
    const edited = withEdits(riso, { 2: '#112233' });
    expect(edited.pigments).toHaveLength(riso.pigments.length);
    expect(edited.pigments[2]!.id).toBe('c-112233');
    expect(edited.pigments[0]).toBe(riso.pigments[0]);
    expect(edited.name).toBe(riso.name);
  });
});

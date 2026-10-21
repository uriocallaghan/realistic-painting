import type { RGB } from './PigmentModel';

/**
 * A small studio palette of oil colours.
 *
 * Values are approximate *linear* reflectances of the masstone, derived from
 * typical sRGB swatches of the named pigments. They are tuning data, not
 * measurements — see docs/RESEARCH-JOURNAL.md.
 */
export interface Pigment {
  id: string;
  name: string;
  /** Colour Index name, for reference. */
  ci: string;
  /** Linear reflectance of the undiluted paint. */
  reflectance: RGB;
  /** Relative tinting strength, 0.3..2 — how much it dominates a mix. */
  strength: number;
  /** Typical gloss of the dry film: roughness 0 (glossy) .. 1 (matte). */
  dryRoughness: number;
  /** Hiding power relative to the model's unit scattering: 2.6 titanium white … 0.35 alizarin (a glazing pigment). */
  hiding: number;
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const hex = (h: string): RGB => {
  const n = parseInt(h.replace('#', ''), 16);
  return [
    srgbToLinear(((n >> 16) & 255) / 255),
    srgbToLinear(((n >> 8) & 255) / 255),
    srgbToLinear((n & 255) / 255),
  ];
};

export const PALETTE: readonly Pigment[] = [
  {
    id: 'titanium-white',
    name: 'Titanium White',
    ci: 'PW6',
    reflectance: hex('#f4f1ea'),
    strength: 1.4,
    dryRoughness: 0.35,
    hiding: 2.6,
  },
  {
    id: 'cadmium-yellow',
    name: 'Cadmium Yellow',
    ci: 'PY35',
    reflectance: hex('#f2c419'),
    strength: 1.1,
    dryRoughness: 0.4,
    hiding: 1.6,
  },
  {
    id: 'yellow-ochre',
    name: 'Yellow Ochre',
    ci: 'PY43',
    reflectance: hex('#c9962a'),
    strength: 0.8,
    dryRoughness: 0.55,
    hiding: 1.4,
  },
  {
    id: 'cadmium-red',
    name: 'Cadmium Red',
    ci: 'PR108',
    reflectance: hex('#c8281e'),
    strength: 1.2,
    dryRoughness: 0.4,
    hiding: 1.7,
  },
  {
    id: 'alizarin-crimson',
    name: 'Alizarin Crimson',
    ci: 'PR83',
    reflectance: hex('#7a1328'),
    strength: 1.6,
    dryRoughness: 0.25,
    hiding: 0.35,
  },
  {
    id: 'ultramarine-blue',
    name: 'Ultramarine Blue',
    ci: 'PB29',
    reflectance: hex('#1f2f8a'),
    strength: 1.0,
    dryRoughness: 0.5,
    hiding: 0.7,
  },
  {
    id: 'phthalo-blue',
    name: 'Phthalo Blue',
    ci: 'PB15:3',
    reflectance: hex('#0b2a5a'),
    strength: 2.0,
    dryRoughness: 0.3,
    hiding: 0.6,
  },
  {
    id: 'viridian',
    name: 'Viridian',
    ci: 'PG18',
    reflectance: hex('#176b4f'),
    strength: 0.9,
    dryRoughness: 0.3,
    hiding: 0.5,
  },
  {
    id: 'burnt-sienna',
    name: 'Burnt Sienna',
    ci: 'PBr7',
    reflectance: hex('#8a4522'),
    strength: 0.9,
    dryRoughness: 0.5,
    hiding: 0.9,
  },
  {
    id: 'burnt-umber',
    name: 'Burnt Umber',
    ci: 'PBr7',
    reflectance: hex('#4a3221'),
    strength: 1.0,
    dryRoughness: 0.55,
    hiding: 1.1,
  },
  {
    id: 'ivory-black',
    name: 'Ivory Black',
    ci: 'PBk9',
    reflectance: hex('#17161a'),
    strength: 1.5,
    dryRoughness: 0.45,
    hiding: 1.6,
  },
];

export function pigmentById(id: string): Pigment {
  const p = PALETTE.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown pigment ${id}`);
  return p;
}

/** Display colour (sRGB hex) for UI swatches. */
export function pigmentHex(p: Pigment): string {
  const toS = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  return (
    '#' +
    p.reflectance
      .map((c) =>
        Math.round(Math.min(1, Math.max(0, toS(c))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

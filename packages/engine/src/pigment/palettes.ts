import { PALETTE, type Pigment } from './palette';
import type { RGB } from './PigmentModel';

/**
 * Named colour palettes. Each palette is a set of paints the painter loads
 * from; only the palette has a name, its colours do not.
 *
 * The reference swatches are design colours (sRGB hex), not measured
 * pigments. Every colour is moved by 1 % per channel (a deterministic,
 * per-colour pattern) so the palettes are inspired by the references
 * rather than copies of them. Physical properties (hiding power, tinting
 * strength, gloss) are derived from the colour itself.
 */
export interface Palette {
  id: string;
  name: string;
  /** One line describing the mood of the palette. */
  mood: string;
  pigments: readonly Pigment[];
}

/** Reference colours before the 1 % variation, exported for tests. */
export const PALETTE_SOURCES: ReadonlyArray<{
  id: string;
  name: string;
  mood: string;
  hex: string[];
}> = [
  {
    id: 'riso',
    name: 'Riso',
    mood: 'Loud print inks: vermilion, magenta, chartreuse, deep navy.',
    hex: [
      '#FF340C',
      '#E0070F',
      '#F03172',
      '#E990A2',
      '#FFAE00',
      '#CAC307',
      '#0F4A42',
      '#9AB3EB',
      '#F9F3DB',
      '#181A4D',
      '#273287',
      '#441B07',
    ],
  },
  {
    id: 'quiet-room',
    name: 'Quiet Room',
    mood: 'Soft charcoal, seashell, lavender and teal with warm accents.',
    hex: [
      '#1D1D1B',
      '#EAE4DA',
      '#808BC5',
      '#245E55',
      '#EAC119',
      '#EAA7C7',
      '#ED773C',
      '#9ED6DF',
      '#C63F3E',
    ],
  },
  {
    id: 'riviera',
    name: 'Riviera',
    mood: 'Ochre, sage, cobalt and blush, sun-faded.',
    hex: [
      '#D7B569',
      '#7F9B7D',
      '#2F52A0',
      '#F9C6C0',
      '#EB5B29',
      '#333332',
      '#F3E8D3',
      '#BFE1DB',
      '#CCBFA1',
    ],
  },
  {
    id: 'signal',
    name: 'Signal',
    mood: 'Neutral greys cut with safety orange and electric blue.',
    hex: [
      '#C8C8C8',
      '#86986C',
      '#ACC4F9',
      '#FF5900',
      '#0D0D0D',
      '#B06944',
      '#FAB42A',
      '#0C76FF',
      '#FFB0D6',
      '#E7E7E7',
    ],
  },
  {
    id: 'sapphire-flame',
    name: 'Sapphire Flame',
    mood: 'Four saturated notes: flame, gold, sky and sapphire.',
    hex: ['#FE6237', '#FFB62E', '#7CC3FF', '#4164FF'],
  },
  {
    id: 'deep-energy',
    name: 'Deep Energy',
    mood: 'Night blues against hot orange and a cold sea white.',
    hex: ['#031273', '#0504AA', '#4F6BFF', '#F59E0B', '#FF4800', '#D7F2FA'],
  },
  {
    id: 'majorelle',
    name: 'Majorelle',
    mood: 'Royal and cobalt blues, burnt orange, obsidian, ivory.',
    hex: ['#091A68', '#152DA9', '#1D46DE', '#F4560E', '#FF7836', '#302622', '#EDE5DB'],
  },
  {
    id: 'orchard',
    name: 'Orchard',
    mood: 'Sunshine, cream, carrot, tomato, forest and kiwi.',
    hex: ['#FFC926', '#F3E8CC', '#F96015', '#D52518', '#18542A', '#9ABC05'],
  },
];

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** Deterministic ±1 % per channel. The sign pattern changes from colour to colour. */
export function vary1(hex: string, index: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const pattern = [
    [1, -1, 1],
    [-1, 1, 1],
    [1, 1, -1],
    [-1, -1, 1],
    [1, -1, -1],
    [-1, 1, -1],
  ][index % 6]!;
  const out = ch.map((c, k) => {
    let d = pattern[k]! * Math.max(1, Math.round(c * 0.01));
    // A channel already at the limit moves the other way, so it still varies.
    if (c + d > 255 || c + d < 0) d = -d;
    return Math.min(255, Math.max(0, c + d));
  });
  return '#' + out.map((c) => c.toString(16).padStart(2, '0')).join('');
}

function physical(
  hex: string,
): Pick<Pigment, 'reflectance' | 'strength' | 'dryRoughness' | 'hiding'> {
  const n = parseInt(hex.replace('#', ''), 16);
  const reflectance: RGB = [
    srgbToLinear(((n >> 16) & 255) / 255),
    srgbToLinear(((n >> 8) & 255) / 255),
    srgbToLinear((n & 255) / 255),
  ];
  const lum = 0.2126 * reflectance[0] + 0.7152 * reflectance[1] + 0.0722 * reflectance[2];
  // Whites and very dark paints are strong and opaque (titanium, mars black);
  // mid-value saturated colours are moderately opaque, like modern pigments.
  const strength =
    1.0 + (0.45 * Math.max(0, lum - 0.6)) / 0.4 + (0.45 * Math.max(0, 0.05 - lum)) / 0.05;
  const hiding = 1.15 + 1.2 * Math.pow(lum, 1.3) + 0.45 * Math.pow(1 - lum, 6);
  return { reflectance, strength, dryRoughness: 0.4, hiding };
}

const STUDIO_OILS: Palette = {
  id: 'studio-oils',
  name: 'Studio Oils',
  mood: 'The classic oil palette: earths, cadmiums, ultramarine, white.',
  pigments: PALETTE,
};

export const PALETTES: readonly Palette[] = [
  STUDIO_OILS,
  ...PALETTE_SOURCES.map((src): Palette => ({
    id: src.id,
    name: src.name,
    mood: src.mood,
    pigments: src.hex.map((h, i): Pigment => ({
      id: `${src.id}-${i + 1}`,
      name: `${src.name} ${i + 1}`,
      ci: '—',
      ...physical(vary1(h, i)),
    })),
  })),
];

export const DEFAULT_PALETTE_ID = STUDIO_OILS.id;

/** Every pigment of every palette, by id (strokes store pigment ids). */
export const ALL_PIGMENTS: readonly Pigment[] = PALETTES.flatMap((p) => p.pigments);

export function paletteById(id: string): Palette {
  return PALETTES.find((p) => p.id === id) ?? STUDIO_OILS;
}

/** Id of a colour the painter mixed by hand: the colour itself, so replays never depend on saved state. */
export function customPigmentId(hex: string): string {
  return `c-${hex.replace('#', '').toLowerCase()}`;
}

const CUSTOM_ID = /^c-([0-9a-f]{6})$/;
const customCache = new Map<string, Pigment>();

function customPigment(id: string): Pigment | undefined {
  const m = CUSTOM_ID.exec(id);
  if (!m) return undefined;
  let pig = customCache.get(id);
  if (!pig) {
    pig = { id, name: `#${m[1]}`, ci: '—', ...physical(`#${m[1]}`) };
    customCache.set(id, pig);
  }
  return pig;
}

/**
 * Look a pigment up in any palette, or decode a hand-mixed colour. Unknown ids
 * (a future palette opened in an older build) fall back to the first studio
 * colour rather than failing a replay.
 */
export function pigmentById(id: string): Pigment {
  return ALL_PIGMENTS.find((x) => x.id === id) ?? customPigment(id) ?? PALETTE[0]!;
}

/** The palette a pigment belongs to. */
export function paletteOfPigment(pigmentId: string): Palette | undefined {
  return PALETTES.find((p) => p.pigments.some((x) => x.id === pigmentId));
}

/** Slot index → sRGB hex: the colours a painter changed in one palette. */
export type PaletteEdits = Readonly<Record<number, string>>;

/** A palette with some of its slots repainted by hand. */
export function withEdits(pal: Palette, edits: PaletteEdits | undefined): Palette {
  if (!edits || Object.keys(edits).length === 0) return pal;
  return {
    ...pal,
    pigments: pal.pigments.map((pig, i) =>
      edits[i] ? pigmentById(customPigmentId(edits[i]!)) : pig,
    ),
  };
}

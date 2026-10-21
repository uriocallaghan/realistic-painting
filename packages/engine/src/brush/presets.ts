/**
 * Brush presets. All brushes derive from the same material system: a set of
 * bristles (or a blade) that contact, deposit, pick up and displace paint.
 * The differences are geometry (shape, count, length, stiffness, splay) and
 * paint transport (capacity, deposit, pickup, groove). Nothing is a stamp.
 */
export type BrushShape = 'flat' | 'bright' | 'filbert' | 'round' | 'fan' | 'knife';

export interface BrushPreset {
  id: string;
  name: string;
  /** One line for the picker. */
  blurb: string;
  status: 'available' | 'planned';
  shape: BrushShape;
  /** Number of simulated bristles. */
  bristleCount: number;
  /** Ferrule thickness as a fraction of its width (ignored for round). */
  aspect: number;
  /** Bristle length in px at size 1 (scaled by brush size). */
  lengthFactor: number;
  /** Length variation per bristle, fraction of length. */
  lengthJitter: number;
  /** Spring stiffness (1/s²) and damping (1/s) of the bristle tip. */
  stiffness: number;
  damping: number;
  /** Extra damping while in contact (bristles drag on the canvas). */
  friction: number;
  /** How far the tips fan out under pressure, fraction of width. */
  splay: number;
  /** Contact footprint radius per bristle, px: base and growth with force. */
  tipRadius: number;
  tipRadiusGain: number;
  /** Maximum penetration of the ferrule towards the canvas, fraction of size. */
  penetration: number;
  /** Paint mass per bristle at full load, per px of brush size (µm·px² / px). A loaded 5 mm hog brush carries ~25 µL. */
  capacity: number;
  /** Fraction of the TIP film deposited per px of travel at unit force. */
  depositRate: number;
  /** Mass picked up into the tip from wet paint per px at unit force (µm·px² per µm of wet height). */
  pickupRate: number;
  /** Depth of the groove each bristle carves into wet paint (fraction of local height, per splat). */
  groove: number;
  /** Minimum size / maximum size in px. */
  sizeRange: [number, number];
  defaultSize: number;
}

const HOG_BASE = {
  status: 'available' as const,
  lengthJitter: 0.03,
  stiffness: 9000,
  damping: 150,
  friction: 110,
  tipRadius: 1.0,
  tipRadiusGain: 1.3,
  penetration: 0.12,
  capacity: 235,
  depositRate: 0.1,
  pickupRate: 0.25,
};

export const HOG_FLAT: BrushPreset = {
  ...HOG_BASE,
  id: 'hog-flat',
  name: 'Hog Bristle Flat',
  blurb: 'Stiff hog hair, long and flat. The workhorse: ridged, loaded strokes.',
  shape: 'flat',
  bristleCount: 144,
  aspect: 0.22,
  lengthFactor: 1.6,
  splay: 0.22,
  groove: 0.14,
  sizeRange: [8, 96],
  defaultSize: 28,
};

export const HOG_BRIGHT: BrushPreset = {
  ...HOG_BASE,
  id: 'hog-bright',
  name: 'Hog Bristle Bright',
  blurb: 'Short, square and very stiff. Thick impasto dabs with a clean edge.',
  shape: 'bright',
  bristleCount: 128,
  aspect: 0.28,
  lengthFactor: 1.0,
  stiffness: 14000,
  damping: 190,
  friction: 90,
  splay: 0.1,
  penetration: 0.1,
  capacity: 260,
  depositRate: 0.12,
  groove: 0.18,
  sizeRange: [8, 96],
  defaultSize: 26,
};

export const FILBERT: BrushPreset = {
  ...HOG_BASE,
  id: 'filbert',
  name: 'Filbert',
  blurb: 'Rounded corners, softer hair. Tapered, blended edges.',
  shape: 'filbert',
  bristleCount: 120,
  aspect: 0.3,
  lengthFactor: 1.7,
  stiffness: 6000,
  damping: 130,
  splay: 0.18,
  tipRadiusGain: 1.2,
  depositRate: 0.09,
  groove: 0.1,
  sizeRange: [8, 96],
  defaultSize: 30,
};

export const ROUND: BrushPreset = {
  ...HOG_BASE,
  id: 'round',
  name: 'Round',
  blurb: 'A pointed tip. Light pressure draws a line; press to open it up.',
  shape: 'round',
  bristleCount: 110,
  aspect: 1,
  lengthFactor: 2.0,
  stiffness: 5000,
  damping: 120,
  friction: 100,
  splay: 0.5,
  tipRadius: 0.9,
  tipRadiusGain: 1.2,
  penetration: 0.22,
  capacity: 200,
  groove: 0.1,
  sizeRange: [4, 60],
  defaultSize: 18,
};

export const FAN: BrushPreset = {
  ...HOG_BASE,
  id: 'fan',
  name: 'Fan',
  blurb: 'Sparse hairs on a wide arc. Breaks paint into fine parallel marks.',
  shape: 'fan',
  bristleCount: 48,
  aspect: 0.12,
  lengthFactor: 1.5,
  lengthJitter: 0.08,
  stiffness: 7000,
  damping: 140,
  splay: 0.3,
  tipRadius: 0.9,
  tipRadiusGain: 1.0,
  penetration: 0.1,
  capacity: 90,
  pickupRate: 0.3,
  groove: 0.12,
  sizeRange: [16, 120],
  defaultSize: 48,
};

export const SABLE_FLAT: BrushPreset = {
  ...HOG_BASE,
  id: 'sable-flat',
  name: 'Sable Flat',
  blurb: 'Very soft, dense, fine hair. Smooth films and glazes, almost no ridges.',
  shape: 'flat',
  bristleCount: 200,
  aspect: 0.2,
  lengthFactor: 1.4,
  lengthJitter: 0.02,
  stiffness: 3000,
  damping: 110,
  friction: 60,
  splay: 0.12,
  tipRadius: 0.6,
  tipRadiusGain: 0.8,
  penetration: 0.14,
  capacity: 140,
  depositRate: 0.07,
  pickupRate: 0.15,
  groove: 0.03,
  sizeRange: [6, 80],
  defaultSize: 30,
};

export const PALETTE_KNIFE: BrushPreset = {
  ...HOG_BASE,
  id: 'palette-knife',
  name: 'Palette Knife',
  blurb: 'A steel edge. Spreads thick paint flat, scrapes wet paint away.',
  shape: 'knife',
  bristleCount: 96,
  aspect: 0.05,
  lengthFactor: 0.6,
  lengthJitter: 0,
  stiffness: 30000,
  damping: 350,
  friction: 60,
  splay: 0,
  tipRadius: 2.5,
  tipRadiusGain: 1.5,
  penetration: 0.08,
  capacity: 900,
  depositRate: 0.06,
  pickupRate: 0.6,
  groove: 0.02,
  sizeRange: [12, 120],
  defaultSize: 40,
};

export const DRY_BRUSH: BrushPreset = {
  ...HOG_BASE,
  id: 'dry-brush',
  name: 'Dry Brush',
  blurb: 'Stiff hair with almost no paint. Scumbles over the tops of the weave.',
  shape: 'flat',
  bristleCount: 96,
  aspect: 0.22,
  lengthFactor: 1.4,
  lengthJitter: 0.1,
  stiffness: 12000,
  damping: 170,
  splay: 0.15,
  tipRadius: 0.6,
  tipRadiusGain: 0.5,
  capacity: 40,
  depositRate: 0.1,
  pickupRate: 0.05,
  groove: 0.1,
  sizeRange: [8, 96],
  defaultSize: 28,
};

export const BRUSHES: readonly BrushPreset[] = [
  HOG_FLAT,
  HOG_BRIGHT,
  FILBERT,
  ROUND,
  FAN,
  SABLE_FLAT,
  PALETTE_KNIFE,
  DRY_BRUSH,
];

export function brushById(id: string): BrushPreset {
  const b = BRUSHES.find((x) => x.id === id);
  if (!b) throw new Error(`Unknown brush ${id}`);
  return b;
}

/** Paint mass one bristle holds at full load for a brush of `size` px. */
export function brushCapacity(preset: BrushPreset, size: number): number {
  return preset.capacity * size;
}

/** Two-compartment bristle constants shared by the WGSL and the CPU twin. */
export const TIP_FRACTION = 0.08;
export const REFILL_RATE = 0.25;
export const TIP_OVERFILL = 1.5;

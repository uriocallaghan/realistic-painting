/**
 * Brush presets. All brushes derive from the same material system: a set of
 * bristles (or a blade) that contact, deposit, pick up and displace paint.
 * v1 ships ONE exceptional bristle brush; the others are declared so the UI
 * and document format are ready, but marked `planned`.
 */
export type BrushShape = 'flat' | 'filbert' | 'knife' | 'round';

export interface BrushPreset {
  id: string;
  name: string;
  status: 'available' | 'planned';
  shape: BrushShape;
  /** Number of simulated bristles. */
  bristleCount: number;
  /** Ferrule thickness as a fraction of its width. */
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
  /** Depth of the groove each bristle carves into wet paint (fraction of local height). */
  groove: number;
  /** Minimum size / maximum size in px. */
  sizeRange: [number, number];
  defaultSize: number;
}

export const HOG_FLAT: BrushPreset = {
  id: 'hog-flat',
  name: 'Hog Bristle Flat',
  status: 'available',
  shape: 'flat',
  bristleCount: 144,
  aspect: 0.22,
  lengthFactor: 1.6,
  // ±3 % length variation: under firm pressure nearly every bristle touches,
  // under a light touch only the longest do (sparse, dry-brush marks).
  lengthJitter: 0.03,
  // ω ≈ 95 rad/s: a tip settles in ~10 ms and lags a fast stroke by a few px,
  // not by half the brush. Damping just under critical; drag adds while touching.
  stiffness: 9000,
  damping: 150,
  friction: 110,
  splay: 0.22,
  tipRadius: 1.0,
  tipRadiusGain: 1.3,
  penetration: 0.12,
  capacity: 235,
  // Rates act on the TIP film (8 % of the capacity), which the reservoir
  // refills at 15 % of its deficit per px: the tip empties and dirties fast,
  // the brush as a whole depletes over a few hundred px.
  depositRate: 0.1,
  pickupRate: 0.25,
  // Per-splat groove depth (fraction of the local film); ~5 overlapping
  // splats per bristle pass carve ≈ 25–35 % of the film in total.
  groove: 0.14,
  sizeRange: [8, 96],
  defaultSize: 28,
};

export const FILBERT: BrushPreset = {
  ...HOG_FLAT,
  id: 'filbert',
  name: 'Filbert Oil Brush',
  status: 'planned',
  shape: 'filbert',
  bristleCount: 120,
  aspect: 0.3,
  stiffness: 6000,
  splay: 0.16,
  groove: 0.2,
};

export const PALETTE_KNIFE: BrushPreset = {
  ...HOG_FLAT,
  id: 'palette-knife',
  name: 'Palette Knife',
  status: 'planned',
  shape: 'knife',
  bristleCount: 64,
  aspect: 0.05,
  stiffness: 20000,
  lengthJitter: 0,
  splay: 0,
  capacity: 900,
  depositRate: 0.15,
  groove: 0.2,
};

export const DRY_BRUSH: BrushPreset = {
  ...HOG_FLAT,
  id: 'dry-brush',
  name: 'Dry Brush',
  status: 'planned',
  bristleCount: 96,
  capacity: 50,
  depositRate: 0.1,
  pickupRate: 0.05,
  tipRadius: 0.6,
  tipRadiusGain: 0.5,
};

export const BRUSHES: readonly BrushPreset[] = [HOG_FLAT, FILBERT, PALETTE_KNIFE, DRY_BRUSH];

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

/**
 * Brush presets. All brushes derive from the same material system: a set of
 * bristles (or a blade) that contact, deposit, pick up and displace paint.
 * The differences are geometry (shape, count, length, stiffness, splay) and
 * paint transport (capacity, deposit, pickup, groove). Nothing is a stamp.
 */
import { MAX_BRISTLES } from '../stroke/constants';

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
  /** Tip-film paint mass per bristle, per px of brush size, divided by TIP_FRACTION (µm·px² / px). Sets how thick a stroke is. */
  capacity: number;
  /**
   * Paint held up the hair at full load, as a multiple of `capacity`. Sets how far a loaded brush paints before
   * it runs dry, independently of how thick the stroke is. A loaded hog brush paints 20–30 cm.
   */
  reservoir: number;
  /** Fraction of the TIP film deposited per px of travel at unit force. */
  depositRate: number;
  /** Mass picked up into the tip from wet paint per px at unit force (µm·px² per µm of wet height). */
  pickupRate: number;
  /** Depth of the groove each bristle carves into wet paint (fraction of local height, per splat). */
  groove: number;
  /**
   * How strongly wet hairs stick together into tufts, 0..1. Tufts leave the striations and small gaps of a
   * real bristle mark; a sable stays smooth, a worn hog brush clumps a lot.
   */
  clump: number;
  /**
   * Surface roughness of the film this tool leaves (0 mirror .. 1 matte). A knife
   * presses paint into glossy plateaus; hog hair leaves a satin, striated film;
   * a dry brush a lean, matte scumble. Uniform gloss is what makes paint look plastic.
   */
  finish: number;
  /**
   * How much a thick body of paint tears into small lumps under this tool, 0..1. Stiff hog hair drags the
   * paste into crumbs; a knife presses it into planes; a soft sable lays it smooth.
   */
  crumble: number;
  /** Lateral wander of each hair as it drags over the canvas tooth, as a fraction of the brush size. */
  wander: number;
  /**
   * False for tools that never carry paint from the palette (blender, rag): they start clean and only pick
   * up, move and lay down the wet paint they meet on the canvas.
   */
  loadsPaint: boolean;
  /** Minimum size / maximum size in px. */
  sizeRange: [number, number];
  /**
   * Largest size whose hairs, at their natural footprint, still close the gaps
   * between them. Bigger brushes keep the same hair count with thicker hairs
   * (see `hairScale`), like a house-painting brush next to an artist's flat.
   */
  hairSize: number;
  defaultSize: number;
}

const HOG_BASE = {
  finish: 0.42,
  crumble: 0.45,
  status: 'available' as const,
  lengthJitter: 0.03,
  stiffness: 9000,
  damping: 150,
  friction: 110,
  tipRadius: 1.0,
  tipRadiusGain: 1.3,
  penetration: 0.12,
  capacity: 460,
  reservoir: 13,
  depositRate: 0.1,
  pickupRate: 0.25,
  clump: 0.45,
  wander: 0.025,
  loadsPaint: true,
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
  sizeRange: [8, 320],
  hairSize: 48,
  defaultSize: 28,
};

export const HOG_BRIGHT: BrushPreset = {
  ...HOG_BASE,
  finish: 0.45,
  crumble: 0.5,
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
  capacity: 520,
  reservoir: 12,
  depositRate: 0.12,
  groove: 0.18,
  clump: 0.35,
  wander: 0.015,
  sizeRange: [8, 280],
  hairSize: 48,
  defaultSize: 26,
};

export const FILBERT: BrushPreset = {
  ...HOG_BASE,
  finish: 0.38,
  crumble: 0.4,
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
  clump: 0.35,
  sizeRange: [8, 300],
  hairSize: 48,
  defaultSize: 30,
};

export const ROUND: BrushPreset = {
  ...HOG_BASE,
  finish: 0.36,
  crumble: 0.35,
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
  capacity: 340,
  reservoir: 16,
  groove: 0.1,
  clump: 0.25,
  wander: 0.03,
  sizeRange: [4, 200],
  hairSize: 36,
  defaultSize: 18,
};

export const FAN: BrushPreset = {
  ...HOG_BASE,
  finish: 0.5,
  crumble: 0.3,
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
  capacity: 140,
  reservoir: 12,
  pickupRate: 0.3,
  groove: 0.12,
  sizeRange: [16, 360],
  hairSize: 120,
  defaultSize: 48,
};

export const SABLE_FLAT: BrushPreset = {
  ...HOG_BASE,
  finish: 0.28,
  crumble: 0.2,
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
  capacity: 220,
  reservoir: 14,
  depositRate: 0.07,
  pickupRate: 0.15,
  groove: 0.03,
  clump: 0.1,
  wander: 0.008,
  sizeRange: [6, 260],
  hairSize: 40,
  defaultSize: 30,
};

export const PALETTE_KNIFE: BrushPreset = {
  ...HOG_BASE,
  finish: 0.12,
  crumble: 0.08,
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
  capacity: 1400,
  reservoir: 10,
  depositRate: 0.06,
  pickupRate: 0.6,
  groove: 0.02,
  clump: 0,
  wander: 0,
  sizeRange: [12, 360],
  hairSize: 120,
  defaultSize: 40,
};

export const DRY_BRUSH: BrushPreset = {
  ...HOG_BASE,
  finish: 0.6,
  crumble: 0.7,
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
  capacity: 80,
  reservoir: 8,
  depositRate: 0.1,
  pickupRate: 0.05,
  groove: 0.1,
  clump: 0.6,
  wander: 0.03,
  sizeRange: [8, 320],
  hairSize: 64,
  defaultSize: 28,
};

export const RIGGER: BrushPreset = {
  ...HOG_BASE,
  finish: 0.3,
  crumble: 0.15,
  id: 'rigger',
  name: 'Rigger',
  blurb: 'Very long, thin hair that holds a lot of paint. Lines, branches, rigging.',
  shape: 'round',
  bristleCount: 48,
  aspect: 1,
  lengthFactor: 4.2,
  lengthJitter: 0.04,
  stiffness: 2600,
  damping: 100,
  friction: 80,
  splay: 0.3,
  tipRadius: 0.7,
  tipRadiusGain: 0.9,
  penetration: 0.3,
  capacity: 320,
  reservoir: 22,
  depositRate: 0.08,
  groove: 0.05,
  clump: 0.15,
  wander: 0.02,
  sizeRange: [2, 40],
  hairSize: 18,
  defaultSize: 6,
};

/** A clean, soft brush: no paint of its own, it softens and fuses the wet paint it crosses. */
export const BLENDER: BrushPreset = {
  ...HOG_BASE,
  finish: 0.3,
  crumble: 0.25,
  id: 'blender',
  name: 'Blender',
  blurb: 'A clean, soft brush. Softens edges and fuses wet colours without adding paint.',
  shape: 'filbert',
  bristleCount: 170,
  aspect: 0.3,
  lengthFactor: 1.6,
  lengthJitter: 0.03,
  stiffness: 3200,
  damping: 120,
  friction: 70,
  splay: 0.2,
  tipRadius: 0.8,
  tipRadiusGain: 1.0,
  penetration: 0.15,
  capacity: 260,
  reservoir: 0,
  depositRate: 0.14,
  pickupRate: 0.4,
  groove: 0.03,
  clump: 0.12,
  wander: 0.01,
  loadsPaint: false,
  sizeRange: [8, 360],
  hairSize: 48,
  defaultSize: 40,
};

/** A cotton rag: lifts wet paint off the canvas (the oil painter's eraser); dry paint stays. */
export const RAG: BrushPreset = {
  ...HOG_BASE,
  finish: 0.7,
  crumble: 0.0,
  id: 'rag',
  name: 'Rag',
  blurb: 'A cotton rag. Wipes wet paint off and reveals the canvas; dry layers stay.',
  shape: 'flat',
  bristleCount: 200,
  aspect: 0.7,
  lengthFactor: 0.5,
  lengthJitter: 0.12,
  stiffness: 6000,
  damping: 200,
  friction: 120,
  splay: 0.1,
  tipRadius: 1.4,
  tipRadiusGain: 1.2,
  penetration: 0.2,
  capacity: 2400,
  reservoir: 0,
  depositRate: 0.004,
  pickupRate: 1.6,
  groove: 0,
  clump: 0.3,
  wander: 0.08,
  loadsPaint: false,
  sizeRange: [16, 600],
  hairSize: 160,
  defaultSize: 60,
};

export const BRUSHES: readonly BrushPreset[] = [
  HOG_FLAT,
  HOG_BRIGHT,
  FILBERT,
  ROUND,
  RIGGER,
  FAN,
  SABLE_FLAT,
  DRY_BRUSH,
  PALETTE_KNIFE,
  BLENDER,
  RAG,
];

export function brushById(id: string): BrushPreset {
  const b = BRUSHES.find((x) => x.id === id);
  if (!b) throw new Error(`Unknown brush ${id}`);
  return b;
}

/**
 * Paint mass one bristle holds at full load for a brush of `size` px. A big
 * brush splits the same paint over more hairs, so the film stays as thick.
 */
export function brushCapacity(preset: BrushPreset, size: number): number {
  return (preset.capacity * size * preset.bristleCount) / hairCount(preset, size);
}

/** How many times larger than `hairSize` the brush is (1 at or below it). */
export function hairGrowth(preset: BrushPreset, size: number): number {
  return Math.max(1, size / preset.hairSize);
}

/**
 * Hairs simulated for a brush of `size` px. Beyond `hairSize` a brush gains
 * hairs (up to MAX_BRISTLES) so a wide stroke keeps fine striations instead
 * of a few thick strands. A knife's samples are a straight edge: fixed count.
 */
export function hairCount(preset: BrushPreset, size: number): number {
  if (preset.shape === 'knife') return preset.bristleCount;
  return Math.min(MAX_BRISTLES, Math.round(preset.bristleCount * hairGrowth(preset, size)));
}

/** Footprint radius multiplier of each hair, so the hairs still close the gaps between them. */
export function hairScale(preset: BrushPreset, size: number): number {
  return hairGrowth(preset, size) * Math.sqrt(preset.bristleCount / hairCount(preset, size));
}

/** Two-compartment bristle constants shared by the WGSL and the CPU twin. */

export const TIP_FRACTION = 0.08;
export const REFILL_RATE = 0.25;
export const TIP_OVERFILL = 1.5;
/**
 * Capillary flow: the reservoir feeds the tip at a rate that falls with its saturation (reservoir mass over that
 * of a fully loaded brush), so a light dip lays thin films and every stroke thins out gradually, ending in a
 * dry-brush scumble instead of stopping dead. flow = REFILL_RATE × (FLOW_FLOOR + (1 − FLOW_FLOOR) × sat^0.75).
 */
export const FLOW_FLOOR = 0.12;
/**
 * Saturated hair holds a full film at its tips; a lightly dipped or emptying brush holds less. The tip is refilled
 * towards tipCap × (TIP_TARGET_MIN + (1 − TIP_TARGET_MIN) × sat^0.6): thin glazes from a light dip, and strokes
 * that thin out as the brush runs dry.
 */
export const TIP_TARGET_MIN = 0.15;

/**
 * Below its default size a brush holds less paint than it spends: the paint up the hair goes with the hair's
 * volume (~size³) while a stroke spends it with its width (~size). Distance painted per load falls as
 * (size / defaultSize)^RESERVOIR_FALLOFF, so a small brush runs dry after a short mark instead of painting as
 * far as a big one. At and above the default size a brush paints the preset's `reservoir` distance.
 */
export const RESERVOIR_FALLOFF = 1.5;

/** Reservoir mass one bristle holds at full load (paint up the hair, excluding the tip film). */
export function brushReservoir(preset: BrushPreset, size: number): number {
  const small = Math.pow(Math.min(1, size / preset.defaultSize), RESERVOIR_FALLOFF);
  return brushCapacity(preset, size) * preset.reservoir * small;
}

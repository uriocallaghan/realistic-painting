/**
 * Brush presets. All brushes derive from the same material system: a set of
 * bristles (or a blade) that contact, deposit, pick up and displace paint.
 * The differences are geometry (shape, count, length, stiffness, splay) and
 * paint transport (capacity, deposit, pickup, groove). Nothing is a stamp.
 */
import { MAX_BRISTLES } from '../stroke/constants';

export type BrushShape = 'flat' | 'bright' | 'filbert' | 'round' | 'fan' | 'knife';

/** The case a tool lives in: what kind of mark it makes, not what it is made of in the simulation. */
export type BrushCollection = 'oil' | 'pencil' | 'pastel' | 'ink';

export const COLLECTIONS: readonly { id: BrushCollection; name: string }[] = [
  { id: 'oil', name: 'Oil' },
  { id: 'pencil', name: 'Pencils' },
  { id: 'pastel', name: 'Oil pastel' },
  { id: 'ink', name: 'Ink' },
];

export interface BrushPreset {
  id: string;
  name: string;
  /** One line for the picker. */
  blurb: string;
  status: 'available' | 'planned';
  collection: BrushCollection;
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
   * How hard the tool presses wet paste into one surface across the stroke, 0..1 (paste.wgsl). A knife blade
   * leaves a plane; the belly of a hog brush leaves the combing of its tufts; a dry brush barely touches it.
   * Absent (0) for dry media.
   */
  press?: number;
  /**
   * How much a dry, waxy stick (oil pastel, crayon) breaks into small crumbs as it is dragged, 0..1. Absent for
   * oil paint: paint is a plastic paste and does not crumble (paste.wgsl shapes it).
   */
  crumble?: number;
  /**
   * How much of the surface's tooth a dry medium skips, 0..1. Paint flows into the valleys of the weave; a pencil
   * or a pastel stick only rubs off on the peaks, and pressing harder pushes it further down. 0 for oil paint
   * and ink; below 0 for a fluid that floods the valleys even from a nearly empty tool.
   */
  tooth: number;
  /**
   * Wetness of what the tool lays, overriding the loaded paint's: 0 for graphite (it never smears or mixes), a
   * little for wax. Absent for oil paint, whose wetness is the load's (and for ink, whose water is its own).
   */
  wetness?: number;
  /**
   * How much more a film of this medium covers and hides than oil paint of the same thickness. Ink is pigment
   * ground far finer and denser in very little binder and wets the whole surface: a film a few µm thick is
   * already solid colour. Default 1.
   */
  hidingGain?: number;
  /**
   * What the tool lays: absent for a film (oil paint, graphite, wax), 'ink' for ink and water that soak into
   * the ground and spread through it before they fix (stroke/wash.ts).
   */
  medium?: 'ink';
  /**
   * What binds the film the tool lays, −1..1 (the film's `phys.y`, mixed by mass where media meet):
   * −1 loose dust (graphite, charcoal: no binder, smudges and lifts into wet paint), 0 drying oil (paint),
   * +1 wax (oil pastel, crayon: never hardens, sheds water, softens under oil). Default 0. Ignored by tools
   * that never carry their own material (blender, rag, colour shaper): they move what they find.
   */
  binder?: number;
  /**
   * How hard the point is against a soft film, 0..1: a hard lead or a crayon point carves through wet oil or a
   * waxy layer (sgraffito) instead of riding over it; a soft pastel only smears. Default 0 (hair, rag).
   */
  hardness?: number;
  /** An ink brush loaded with clean water only, whatever colour is picked. */
  waterOnly?: boolean;
  /**
   * A solid stick (pencil, pastel): it is never dipped, so it always lays its full body and never runs dry.
   */
  solid?: boolean;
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
  collection: 'oil' as const,
  tooth: 0,
  finish: 0.42,
  press: 0.3,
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
  defaultSize: 64,
};

export const HOG_BRIGHT: BrushPreset = {
  ...HOG_BASE,
  finish: 0.45,
  press: 0.35,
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
  defaultSize: 56,
};

export const FILBERT: BrushPreset = {
  ...HOG_BASE,
  finish: 0.38,
  press: 0.35,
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
  defaultSize: 64,
};

export const ROUND: BrushPreset = {
  ...HOG_BASE,
  finish: 0.36,
  press: 0.3,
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
  defaultSize: 40,
};

export const FAN: BrushPreset = {
  ...HOG_BASE,
  finish: 0.5,
  press: 0.25,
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
  defaultSize: 100,
};

export const SABLE_FLAT: BrushPreset = {
  ...HOG_BASE,
  finish: 0.28,
  press: 0.45,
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
  defaultSize: 60,
};

export const PALETTE_KNIFE: BrushPreset = {
  ...HOG_BASE,
  finish: 0.3,
  press: 0.9,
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
  defaultSize: 80,
};

export const DRY_BRUSH: BrushPreset = {
  ...HOG_BASE,
  finish: 0.6,
  press: 0.1,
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
  defaultSize: 64,
};

export const RIGGER: BrushPreset = {
  ...HOG_BASE,
  finish: 0.3,
  press: 0.2,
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
  defaultSize: 12,
};

/** A clean, soft brush: no paint of its own, it softens and fuses the wet paint it crosses. */
export const BLENDER: BrushPreset = {
  ...HOG_BASE,
  finish: 0.3,
  press: 0.5,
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
  defaultSize: 80,
};

/** A cotton rag: lifts wet paint off the canvas (the oil painter's eraser); dry paint stays. */
export const RAG: BrushPreset = {
  ...HOG_BASE,
  finish: 0.7,
  press: 0.2,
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
  defaultSize: 130,
};

/* ------------------------------------------------------------------ */
/* Pencils. A solid point that wears against the tooth: no hairs to splay,
 * no paint to run out of, nothing wet to smear. The core is a dense disc of
 * stiff "hairs" so the same contact model draws it; `tooth` makes it bite
 * only the peaks of the surface unless pressed hard. */

const PENCIL_BASE = {
  ...HOG_BASE,
  collection: 'pencil' as const,
  solid: true,
  wetness: 0,
  shape: 'round' as const,
  aspect: 1,
  lengthJitter: 0.01,
  stiffness: 40000,
  damping: 420,
  friction: 60,
  splay: 0.04,
  tipRadius: 0.7,
  tipRadiusGain: 0.6,
  reservoir: 400,
  pickupRate: 0.02,
  groove: 0,
  clump: 0,
  crumble: 0,
  wander: 0.004,
};

export const PENCIL_2H: BrushPreset = {
  ...PENCIL_BASE,
  binder: -1,
  hardness: 1,
  id: 'pencil-2h',
  name: '2H Pencil',
  blurb: 'Hard, fine lead. Light, crisp lines that only graze the tooth.',
  finish: 0.32,
  tooth: 0.68,
  bristleCount: 40,
  lengthFactor: 0.9,
  penetration: 0.12,
  capacity: 40,
  depositRate: 0.16,
  // Graphite is dense: a film a micron thick already reads as a grey line.
  hidingGain: 1.9,
  sizeRange: [1, 12],
  hairSize: 12,
  defaultSize: 3,
};

export const PENCIL_HB: BrushPreset = {
  ...PENCIL_BASE,
  binder: -1,
  hardness: 0.8,
  id: 'pencil-hb',
  name: 'HB Pencil',
  blurb: 'The everyday lead. Sketching and hatching; pressure darkens the line.',
  finish: 0.3,
  tooth: 0.66,
  bristleCount: 48,
  lengthFactor: 0.9,
  penetration: 0.16,
  capacity: 45,
  depositRate: 0.2,
  hidingGain: 2.4,
  sizeRange: [1, 16],
  hairSize: 16,
  defaultSize: 3,
};

export const PENCIL_6B: BrushPreset = {
  ...PENCIL_BASE,
  binder: -1,
  hardness: 0.5,
  id: 'pencil-6b',
  name: '6B Pencil',
  blurb: 'Soft, dark lead with a graphite sheen. Rich tone, grainy at a light touch.',
  finish: 0.26,
  tooth: 0.6,
  bristleCount: 64,
  lengthFactor: 0.8,
  stiffness: 24000,
  splay: 0.08,
  tipRadiusGain: 0.9,
  penetration: 0.22,
  capacity: 90,
  depositRate: 0.26,
  hidingGain: 2.2,
  crumble: 0.1,
  sizeRange: [2, 24],
  hairSize: 24,
  defaultSize: 5,
};

export const CHARCOAL_PENCIL: BrushPreset = {
  ...PENCIL_BASE,
  binder: -1,
  hardness: 0.45,
  id: 'charcoal-pencil',
  name: 'Charcoal Pencil',
  blurb: 'Compressed charcoal in wood. Velvet-matte blacks that break on the grain.',
  finish: 0.9,
  tooth: 0.7,
  bristleCount: 64,
  lengthFactor: 0.8,
  stiffness: 26000,
  splay: 0.06,
  tipRadiusGain: 0.8,
  penetration: 0.2,
  capacity: 100,
  depositRate: 0.28,
  hidingGain: 1.8,
  pickupRate: 0.05,
  crumble: 0.35,
  wander: 0.008,
  sizeRange: [2, 24],
  hairSize: 24,
  defaultSize: 6,
};

export const COLOUR_PENCIL: BrushPreset = {
  ...PENCIL_BASE,
  binder: 0.6,
  hardness: 0.7,
  id: 'colour-pencil',
  name: 'Colour Pencil',
  blurb: 'Waxy coloured lead. Builds up in layers; burnish hard to fill the grain.',
  finish: 0.62,
  tooth: 0.66,
  wetness: 0.04,
  bristleCount: 52,
  lengthFactor: 0.9,
  penetration: 0.24,
  capacity: 110,
  depositRate: 0.18,
  hidingGain: 1.5,
  sizeRange: [1, 18],
  hairSize: 18,
  defaultSize: 4,
};

export const GRAPHITE_STICK: BrushPreset = {
  ...PENCIL_BASE,
  binder: -1,
  hardness: 0.35,
  id: 'graphite-stick',
  name: 'Graphite Stick',
  blurb: 'A woodless block laid on its side. Broad, even tone that reveals the weave.',
  shape: 'bright',
  finish: 0.28,
  tooth: 0.85,
  bristleCount: 160,
  aspect: 0.3,
  lengthFactor: 0.4,
  lengthJitter: 0,
  stiffness: 30000,
  splay: 0,
  tipRadius: 1.0,
  tipRadiusGain: 0.7,
  penetration: 0.14,
  capacity: 30,
  depositRate: 0.22,
  sizeRange: [8, 120],
  hairSize: 40,
  defaultSize: 48,
};

/* ------------------------------------------------------------------ */
/* Oil pastels and crayons. Pigment bound in wax and oil: a stick that is
 * soft enough to leave a body of colour, waxy enough to skip the valleys at
 * a light touch and crumble at the edges, and it stays workable (smudges,
 * blends, scrapes) because it never dries. */

const PASTEL_BASE = {
  ...HOG_BASE,
  collection: 'pastel' as const,
  solid: true,
  wetness: 0.35,
  lengthJitter: 0.02,
  stiffness: 26000,
  damping: 360,
  friction: 90,
  splay: 0.03,
  tipRadius: 1.1,
  tipRadiusGain: 1.0,
  reservoir: 120,
  pickupRate: 0.12,
  groove: 0.02,
  clump: 0,
  wander: 0.006,
};

export const OIL_PASTEL: BrushPreset = {
  ...PASTEL_BASE,
  binder: 1,
  hardness: 0.12,
  id: 'oil-pastel',
  name: 'Oil Pastel',
  blurb: 'The worn end of a pastel stick. Creamy colour that catches on the grain.',
  shape: 'bright',
  finish: 0.55,
  crumble: 0.75,
  tooth: 0.78,
  bristleCount: 150,
  aspect: 0.6,
  lengthFactor: 0.5,
  penetration: 0.1,
  capacity: 110,
  depositRate: 0.12,
  sizeRange: [8, 60],
  hairSize: 40,
  defaultSize: 36,
};

export const PASTEL_SIDE: BrushPreset = {
  ...PASTEL_BASE,
  binder: 1,
  hardness: 0.1,
  id: 'pastel-side',
  name: 'Pastel Side',
  blurb: 'A broken stick dragged on its side. Wide, skipping passes over the weave.',
  shape: 'bright',
  finish: 0.58,
  crumble: 0.6,
  tooth: 0.88,
  bristleCount: 180,
  aspect: 0.3,
  lengthFactor: 0.35,
  lengthJitter: 0.01,
  splay: 0,
  penetration: 0.06,
  capacity: 90,
  depositRate: 0.12,
  sizeRange: [16, 140],
  hairSize: 60,
  defaultSize: 80,
};

export const SOFT_PASTEL: BrushPreset = {
  ...PASTEL_BASE,
  binder: 1,
  hardness: 0.03,
  id: 'soft-oil-pastel',
  name: 'Soft Oil Pastel',
  blurb: 'Extra-soft, buttery stick. Thick, smearable colour that buries the grain.',
  shape: 'bright',
  finish: 0.5,
  crumble: 0.9,
  tooth: 0.5,
  wetness: 0.5,
  bristleCount: 160,
  aspect: 0.65,
  lengthFactor: 0.6,
  stiffness: 14000,
  splay: 0.08,
  tipRadiusGain: 1.3,
  penetration: 0.16,
  capacity: 230,
  depositRate: 0.11,
  pickupRate: 0.2,
  groove: 0.05,
  sizeRange: [8, 70],
  hairSize: 44,
  defaultSize: 40,
};

export const WAX_CRAYON: BrushPreset = {
  ...PASTEL_BASE,
  binder: 1,
  hardness: 0.4,
  id: 'wax-crayon',
  name: 'Wax Crayon',
  blurb: 'Hard paraffin crayon. Thin, waxy, shiny strokes full of bare grain.',
  shape: 'round',
  finish: 0.4,
  crumble: 0.3,
  tooth: 0.85,
  wetness: 0.05,
  bristleCount: 90,
  aspect: 1,
  lengthFactor: 0.5,
  stiffness: 34000,
  splay: 0.02,
  tipRadius: 1.0,
  tipRadiusGain: 0.7,
  penetration: 0.3,
  capacity: 110,
  depositRate: 0.16,
  pickupRate: 0.04,
  groove: 0,
  sizeRange: [4, 40],
  hairSize: 30,
  defaultSize: 20,
};

export const OIL_BAR: BrushPreset = {
  ...PASTEL_BASE,
  binder: 0.2,
  hardness: 0.03,
  id: 'oil-bar',
  name: 'Oil Bar',
  blurb: 'Oil paint in a fat stick. Juicy, wet impasto drawn straight onto the canvas.',
  shape: 'filbert',
  finish: 0.36,
  crumble: 0.55,
  tooth: 0.12,
  wetness: 0.85,
  bristleCount: 170,
  aspect: 0.85,
  lengthFactor: 0.7,
  stiffness: 9000,
  splay: 0.12,
  tipRadius: 1.2,
  tipRadiusGain: 1.4,
  penetration: 0.2,
  capacity: 520,
  reservoir: 60,
  depositRate: 0.1,
  pickupRate: 0.25,
  groove: 0.08,
  sizeRange: [10, 90],
  hairSize: 50,
  defaultSize: 50,
};

/** A rubber-tipped colour shaper: no colour of its own, it pushes, smudges and blends pastel and paint. */
export const COLOUR_SHAPER: BrushPreset = {
  ...PASTEL_BASE,
  hardness: 0.25,
  id: 'colour-shaper',
  name: 'Colour Shaper',
  blurb: 'A firm rubber tip. Smudges, blends and pushes pastel without adding any.',
  shape: 'filbert',
  solid: false,
  wetness: undefined,
  finish: 0.45,
  crumble: 0.2,
  tooth: 0,
  bristleCount: 140,
  aspect: 0.7,
  lengthFactor: 0.6,
  stiffness: 18000,
  splay: 0.05,
  tipRadius: 1.0,
  tipRadiusGain: 1.1,
  penetration: 0.16,
  capacity: 260,
  reservoir: 0,
  depositRate: 0.16,
  pickupRate: 0.45,
  groove: 0.02,
  loadsPaint: false,
  sizeRange: [6, 60],
  hairSize: 40,
  defaultSize: 32,
};

/* ------------------------------------------------------------------ */
/* Ink (Chinese ink painting). Soot and glue let down with water, laid with
 * soft Chinese brushes that hold a lot of liquid. The brush lays ink and
 * water, not a paste: the water runs through the paper and carries the ink
 * with it until the fibres catch it (stroke/wash.ts). How dark the ink is
 * comes from how much water it is let down with (load.water); every brush
 * is loaded darker at the tip than in the belly, so one stroke holds several
 * tones. As the brush runs dry its hairs part and the stroke breaks into
 * flying white. */

const INK_BASE = {
  ...HOG_BASE,
  collection: 'ink' as const,
  medium: 'ink' as const,
  tooth: 0,
  finish: 0.7,
  groove: 0,
  pickupRate: 0.04,
  shape: 'round' as const,
  aspect: 1,
  lengthJitter: 0.03,
};

export const LANZHU_BRUSH: BrushPreset = {
  ...INK_BASE,
  id: 'lanzhu-brush',
  name: 'Orchid & Bamboo',
  blurb:
    'A springy wolf-and-goat round with a sharp point. Leaves, stems, orchids: press, lift, turn.',
  bristleCount: 110,
  lengthFactor: 2.4,
  stiffness: 6000,
  damping: 130,
  friction: 80,
  splay: 0.5,
  tipRadius: 0.8,
  tipRadiusGain: 1.2,
  penetration: 0.3,
  capacity: 420,
  reservoir: 14,
  depositRate: 0.1,
  clump: 0.25,
  wander: 0.015,
  sizeRange: [4, 80],
  hairSize: 36,
  defaultSize: 36,
};

export const GOAT_BRUSH: BrushPreset = {
  ...INK_BASE,
  id: 'goat-brush',
  name: 'Goat-hair Brush',
  blurb: 'Soft, absorbent goat hair with a big belly. Wet, full strokes that bloom into the paper.',
  bristleCount: 160,
  lengthFactor: 2.2,
  stiffness: 2500,
  damping: 100,
  friction: 70,
  splay: 0.65,
  tipRadius: 0.85,
  tipRadiusGain: 1.3,
  penetration: 0.35,
  capacity: 600,
  reservoir: 20,
  depositRate: 0.09,
  clump: 0.3,
  wander: 0.02,
  sizeRange: [8, 160],
  hairSize: 48,
  defaultSize: 80,
};

export const LEAF_VEIN_BRUSH: BrushPreset = {
  ...INK_BASE,
  id: 'leaf-vein-brush',
  name: 'Leaf-vein Brush',
  blurb: 'A slim wolf-hair liner. Veins, whiskers, outlines: long even lines from a full tip.',
  bristleCount: 40,
  lengthFactor: 3,
  lengthJitter: 0.02,
  stiffness: 7000,
  damping: 140,
  friction: 70,
  splay: 0.25,
  tipRadius: 0.6,
  tipRadiusGain: 0.8,
  penetration: 0.25,
  capacity: 260,
  reservoir: 18,
  depositRate: 0.1,
  clump: 0.1,
  wander: 0.008,
  sizeRange: [2, 24],
  hairSize: 16,
  defaultSize: 10,
};

export const MOUNTAIN_HORSE_BRUSH: BrushPreset = {
  ...INK_BASE,
  id: 'mountain-horse-brush',
  name: 'Mountain-horse Brush',
  blurb:
    'Stiff, coarse hair that holds little. Rocks, bark and texture strokes that break into flying white.',
  bristleCount: 90,
  lengthFactor: 1.6,
  lengthJitter: 0.08,
  stiffness: 11000,
  damping: 160,
  friction: 100,
  splay: 0.45,
  tipRadius: 0.7,
  tipRadiusGain: 0.8,
  penetration: 0.2,
  capacity: 160,
  reservoir: 5,
  depositRate: 0.14,
  clump: 0.55,
  wander: 0.03,
  sizeRange: [6, 120],
  hairSize: 40,
  defaultSize: 56,
};

export const PAIBI_BRUSH: BrushPreset = {
  ...INK_BASE,
  id: 'paibi',
  name: 'Paibi Wash Brush',
  blurb: 'A row of goat brushes bound flat. Skies, mist and grounds in broad, even washes.',
  shape: 'flat',
  bristleCount: 200,
  aspect: 0.18,
  lengthFactor: 1.6,
  lengthJitter: 0.02,
  stiffness: 2600,
  damping: 110,
  friction: 60,
  splay: 0.12,
  tipRadius: 0.8,
  tipRadiusGain: 1,
  penetration: 0.18,
  capacity: 480,
  reservoir: 16,
  depositRate: 0.08,
  clump: 0.08,
  wander: 0.006,
  sizeRange: [20, 360],
  hairSize: 60,
  defaultSize: 160,
};

/** Clean water on a soft brush: it carries no ink, it dilutes, spreads and blooms the wet ink it meets. */
export const WATER_BRUSH: BrushPreset = {
  ...INK_BASE,
  id: 'water-brush',
  name: 'Water Brush',
  blurb: 'Clean water. Softens and spreads wet ink, opens blooms; dry ink stays where it is.',
  waterOnly: true,
  bristleCount: 120,
  lengthFactor: 2,
  stiffness: 3000,
  damping: 110,
  friction: 70,
  splay: 0.5,
  tipRadius: 0.85,
  tipRadiusGain: 1.2,
  penetration: 0.3,
  capacity: 560,
  reservoir: 18,
  depositRate: 0.1,
  clump: 0.2,
  wander: 0.015,
  sizeRange: [6, 120],
  hairSize: 40,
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
  PENCIL_2H,
  PENCIL_HB,
  PENCIL_6B,
  CHARCOAL_PENCIL,
  COLOUR_PENCIL,
  GRAPHITE_STICK,
  OIL_PASTEL,
  SOFT_PASTEL,
  PASTEL_SIDE,
  WAX_CRAYON,
  OIL_BAR,
  COLOUR_SHAPER,
  LANZHU_BRUSH,
  GOAT_BRUSH,
  LEAF_VEIN_BRUSH,
  MOUNTAIN_HORSE_BRUSH,
  PAIBI_BRUSH,
  WATER_BRUSH,
];

/** Tools that were replaced, by the tool that took their place (saved brush settings still open). */
const RENAMED: Readonly<Record<string, string>> = {
  fineliner: 'leaf-vein-brush',
  'dip-pen': 'leaf-vein-brush',
  'brush-pen': 'lanzhu-brush',
  'calligraphy-nib': 'lanzhu-brush',
  'sumi-brush': 'goat-brush',
  'ink-wash': 'paibi',
};

/** deposit.wgsl BINDER_INHERIT: a tool that carries no material of its own leaves the film's binder as it is. */
export const BINDER_INHERIT = 2;

/** The binder a tool's film carries (params6.z), or BINDER_INHERIT. */
export function toolBinder(preset: BrushPreset): number {
  return preset.loadsPaint ? (preset.binder ?? 0) : BINDER_INHERIT;
}

export function brushById(id: string): BrushPreset {
  const b = BRUSHES.find((x) => x.id === (RENAMED[id] ?? id));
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

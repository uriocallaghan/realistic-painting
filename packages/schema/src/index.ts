/**
 * @linseed/schema — the versioned painting document.
 *
 * Pure data. No DOM, no GPU, no React. Everything the engine needs to
 * reconstruct a painting (input history + physical surface metadata) lives here,
 * so a future native (Metal) implementation can consume the very same files.
 */
import { z } from 'zod';

export const SCHEMA_VERSION = 1 as const;

/** One raw input sample as delivered by the pointer (not a simulation substep). */
export const StrokeSampleSchema = z.object({
  /** Milliseconds since stroke start. */
  t: z.number(),
  /** Canvas-space position in pixels. */
  x: z.number(),
  y: z.number(),
  /** Normalised pressure 0..1. */
  p: z.number().min(0).max(1),
  /** Tilt in degrees, -90..90, per the Pointer Events spec. */
  tiltX: z.number(),
  tiltY: z.number(),
  /** Azimuth of the barrel in radians (0 = +x), or NaN when the stylus does not report it. */
  azimuth: z.number().or(z.nan()),
});
export type StrokeSample = z.infer<typeof StrokeSampleSchema>;

/** The brush loading state at the start of a stroke. */
export const BrushLoadSchema = z.object({
  /** Primary pigment id from the palette. */
  primary: z.string(),
  /** Optional secondary pigment id (two pigments on the same brush). */
  secondary: z.string().nullable(),
  /** 0 = only primary, 1 = only secondary. */
  ratio: z.number().min(0).max(1),
  /** How much paint the brush carries, 0..1 of its capacity. */
  amount: z.number().min(0).max(1),
  /** Wetness of the carried paint, 0..1 (1 = fresh from the tube with medium). */
  wetness: z.number().min(0).max(1),
  /** Ink brushes: how far the ink is let down with water, 0 (straight from the stone) .. 1 (clean water). */
  water: z.number().min(0).max(1).optional(),
});
export type BrushLoad = z.infer<typeof BrushLoadSchema>;

export const StrokeSchema = z.object({
  id: z.string(),
  brushId: z.string(),
  /** Brush size in canvas pixels (width of the ferrule for flat brushes). */
  size: z.number().positive(),
  /** Seed for per-stroke bristle jitter. Makes the stroke reproducible. */
  seed: z.number().int(),
  load: BrushLoadSchema,
  /** Document time (ms) at which the stroke started. Drives drying between strokes. */
  startTime: z.number(),
  samples: z.array(StrokeSampleSchema),
  /** Version of the simulation that produced this stroke. */
  engineVersion: z.number().int(),
  /** Paint layer the stroke was made on (absent: the base layer of older paintings). */
  layer: z.string().optional(),
});
export type Stroke = z.infer<typeof StrokeSchema>;

/** sRGB of the white-primed linen ground (linear 0.82, 0.78, 0.70). */
export const DEFAULT_GROUND = '#eae5da';

export const CanvasSpecSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Physical pitch of one pixel in micrometres (2048 px ≈ 30 cm → ~150 µm). */
  pxPitchUm: z.number().positive(),
  substratePreset: z.enum([
    'linen-fine',
    'linen-medium',
    'cotton-coarse',
    'jute-coarse',
    'oil-paper',
    'panel-smooth',
    // Photogrammetry scans of real fabrics and paper (CC0), sampled from height maps.
    'scan-linen-raw',
    'scan-linen-fine',
    'scan-canvas-heavy',
    'scan-burlap',
    'scan-paper',
    // Handmade xuan paper for ink: raw (absorbent, the ink spreads) and sized with alum (it stays put).
    'xuan-raw',
    'xuan-sized',
  ]),
  substrateSeed: z.number().int(),
  /** Colour of the primed ground, sRGB hex. Default: white-primed linen. */
  ground: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default(DEFAULT_GROUND),
  /** How hand-made the ground looks: gesso brush marks, slubs, stains. 0 = clean, 1 = rough. */
  imperfections: z.number().min(0).max(1).default(0),
});
export type CanvasSpec = z.infer<typeof CanvasSpecSchema>;

export const StudioLightSchema = z.object({
  /** Direction the light comes from, radians, 0 = from the right, π/2 = from the top. */
  azimuth: z.number(),
  /** Elevation above the canvas plane, radians (0 = raking, π/2 = frontal). */
  elevation: z.number(),
  intensity: z.number().min(0),
  /** How deep the paint relief reads: 0 = flat colour, 1 = default, 3 = heavy impasto. Visual only. */
  depth: z.number().min(0).default(1),
  /** Sheen of the oil film: 0 = matte, 1 = satin oil, 2 = varnished. */
  gloss: z.number().min(0).default(1),
  /** Strength of the ambient occlusion in grooves and between ridges. */
  ao: z.number().min(0).default(1),
  /** Strength of the shadows ridges cast under the key light. */
  shadow: z.number().min(0).default(1),
  /** Visibility of the canvas weave under thin paint. */
  weave: z.number().min(0).default(1),
});
export type StudioLight = z.infer<typeof StudioLightSchema>;
/** A light whose look settings may be left out (they default to 1). */
export type StudioLightInput = z.input<typeof StudioLightSchema>;

/** The studio lamp of a new painting: upper left, ~41° above the canvas (a slightly raking light reveals relief). */
export const DEFAULT_LIGHT: StudioLight = {
  azimuth: Math.PI * 0.75,
  elevation: Math.PI * 0.23,
  intensity: 1,
  depth: 1,
  gloss: 1,
  ao: 1,
  shadow: 1,
  weave: 1,
};

/** One paint layer. Paint on a layer mixes only with wet paint on the same layer. */
export const LayerSchema = z.object({
  id: z.string(),
  name: z.string(),
  visible: z.boolean().default(true),
  /** 0..1 */
  opacity: z.number().min(0).max(1).default(1),
});
export type Layer = z.infer<typeof LayerSchema>;

/** Paintings made before layers existed have exactly this one. */
export const BASE_LAYER_ID = 'base';

export const DocumentSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string(),
  title: z.string(),
  createdAt: z.number(),
  modifiedAt: z.number(),
  canvas: CanvasSpecSchema,
  light: StudioLightSchema,
  /** Paint layers, bottom to top. */
  layers: z
    .array(LayerSchema)
    .min(1)
    .default([{ id: BASE_LAYER_ID, name: 'Layer 1', visible: true, opacity: 1 }]),
  /** The layer new strokes go to. */
  activeLayer: z.string().default(BASE_LAYER_ID),
  /** Complete input history. Strokes past `undoCursor` are redo-able. */
  strokes: z.array(StrokeSchema),
  undoCursor: z.number().int().min(0),
  /** Accumulated document time in ms (painting + idle), used for drying. */
  documentTime: z.number(),
});
export type PaintingDocument = z.infer<typeof DocumentSchema>;

/** A persisted snapshot of one 64×64 tile of the physical surface. */
export interface TileSnapshotMeta {
  docId: string;
  tile: number;
  /** Monotonic revision; the highest revision per tile is the current state. */
  rev: number;
  /** Byte lengths of the three planes inside the (deflated) blob. */
  bytes: { paint: number; height: number; phys: number };
}

export const TILE_SIZE = 64;

export function createEmptyDocument(
  partial: Partial<Pick<PaintingDocument, 'id' | 'title'>> & { canvas?: Partial<CanvasSpec> } = {},
): PaintingDocument {
  const now = Date.now();
  return {
    schemaVersion: SCHEMA_VERSION,
    id: partial.id ?? cryptoId(),
    title: partial.title ?? 'Untitled Painting',
    createdAt: now,
    modifiedAt: now,
    canvas: {
      width: 2048,
      height: 2048,
      pxPitchUm: 150,
      substratePreset: 'linen-medium',
      substrateSeed: (now % 2147483647) | 0,
      ground: DEFAULT_GROUND,
      imperfections: 0.25,
      ...partial.canvas,
    },
    light: { ...DEFAULT_LIGHT },
    layers: [{ id: BASE_LAYER_ID, name: 'Layer 1', visible: true, opacity: 1 }],
    activeLayer: BASE_LAYER_ID,
    strokes: [],
    undoCursor: 0,
    documentTime: 0,
  };
}

export function cryptoId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return g.crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/* ------------------------------------------------------------------ */
/* Migrations                                                          */
/* ------------------------------------------------------------------ */

type Migration = (input: Record<string, unknown>) => Record<string, unknown>;

/** Chain of pure v(n) → v(n+1) migrations, indexed by source version. */
const migrations: Record<number, Migration> = {
  // 0 → 1: pre-release documents had no `documentTime` and no `title`.
  0: (d) => ({
    ...d,
    schemaVersion: 1,
    title: d.title ?? 'Untitled Painting',
    documentTime: d.documentTime ?? 0,
  }),
};

export function migrateDocument(raw: unknown): PaintingDocument {
  if (typeof raw !== 'object' || raw === null) throw new Error('Not a document');
  let doc = raw as Record<string, unknown>;
  let v = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : 0;
  while (v < SCHEMA_VERSION) {
    const m = migrations[v];
    if (!m) throw new Error(`No migration from schema v${v}`);
    doc = m(doc);
    v = doc.schemaVersion as number;
  }
  return DocumentSchema.parse(doc);
}

export function validateDocument(doc: unknown): PaintingDocument {
  return DocumentSchema.parse(doc);
}

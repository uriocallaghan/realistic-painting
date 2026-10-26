export { Engine, ENGINE_VERSION } from './Engine';
export type { EngineOptions, EngineStats, StrokeStart } from './Engine';
export { Persistence, StorageFullError } from './doc/Persistence';
export type { DocumentSummary, TilePlanes } from './doc/Persistence';
export { WebGpuBackend } from './gpu/webgpu/WebGpuBackend';
export type { GpuBackend, GpuCapabilities, GpuDiagnostics, DiagnosticEvent } from './gpu/Backend';
export { PALETTE, pigmentHex } from './pigment/palette';
export {
  PALETTES,
  PALETTE_SOURCES,
  ALL_PIGMENTS,
  DEFAULT_PALETTE_ID,
  paletteById,
  customPigmentId,
  paletteOfPigment,
  pigmentById,
  withEdits,
  vary1,
} from './pigment/palettes';
export type { Palette, PaletteEdits } from './pigment/palettes';
export type { Pigment } from './pigment/palette';
export {
  kmLite,
  rgbLite,
  pigmentModels,
  ksFromReflectance,
  reflectanceFromKs,
} from './pigment/PigmentModel';
export type { PigmentModel, RGB } from './pigment/PigmentModel';
export {
  BRUSHES,
  COLLECTIONS,
  HOG_FLAT,
  HOG_BRIGHT,
  FILBERT,
  ROUND,
  FAN,
  SABLE_FLAT,
  PALETTE_KNIFE,
  DRY_BRUSH,
  RIGGER,
  BLENDER,
  RAG,
  brushById,
  brushCapacity,
} from './brush/presets';
export type { BrushCollection, BrushPreset, BrushShape } from './brush/presets';
export { DEFAULT_INK_WATER, WASH } from './stroke/wash';
export { BrushSimulator, makeLayout, stepLoad, SPLAT_FLOATS } from './brush/BristleModel';
export type { Substep, BristleLayout, LoadState, CanvasSample } from './brush/BristleModel';
export { StrokeScheduler } from './stroke/StrokeScheduler';
export { DEFAULT_SIM_PARAMS } from './stroke/SimParams';
export type { SimParams } from './stroke/SimParams';
export { canvasToScreen, screenToCanvas, invertView, Renderer } from './render/Renderer';
export { lightDirection } from './render/light';
export { kmLiteMath, rgbLiteMath } from './pigment/PigmentMath';
export type { PigmentMath } from './pigment/PigmentMath';
export type { ViewTransform, ViewMode } from './render/Renderer';
export { SUBSTRATE_PRESETS } from './canvas/CanvasState';
export type { Rect } from './canvas/Rect';
export { composeShader } from './gpu/ShaderCatalog';

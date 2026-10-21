/**
 * The physical surface on the GPU.
 *
 * State textures (full canvas size):
 *   paint     rgba16float  linear reflectance RGB of the paint film, A = coverage
 *   height    r32float     paint thickness in µm
 *   phys      rgba16float  wetness, viscosity, roughness, hiding power of the film
 *   substrate rgba8unorm   weave relief, absorbency, fibre noise (static, seeded)
 *   shade     rgba16float  normal.xy, ambient occlusion (derived, dirty-region updates)
 *
 * Plus a working window (≤ 1024²) that receives a snapshot of the region a
 * pass is about to modify, because storage textures cannot be read and written
 * in the same pass and full-size ping-pong would double the memory.
 */
import type { CanvasSpec } from '@linseed/schema';
import { TILE_SIZE } from '@linseed/schema';
import type { CommandRecorder, GpuBackend, GpuTexture } from '../gpu/Backend';
import { bytesPerPixel } from '../gpu/Backend';
import type { Rect } from './Rect';
import { clampRect } from './Rect';

export const WINDOW_MAX = 1024;

export interface SubstratePreset {
  periodPx: number;
  gesso: number;
  absorb: number;
  reliefUm: number;
}

export const SUBSTRATE_PRESETS: Record<CanvasSpec['substratePreset'], SubstratePreset> = {
  'linen-fine': { periodPx: 4.5, gesso: 0.55, absorb: 0.35, reliefUm: 22 },
  'linen-medium': { periodPx: 6.5, gesso: 0.4, absorb: 0.4, reliefUm: 40 },
  'cotton-coarse': { periodPx: 9, gesso: 0.3, absorb: 0.5, reliefUm: 65 },
  'panel-smooth': { periodPx: 6, gesso: 1, absorb: 0.2, reliefUm: 5 },
};

export class CanvasState {
  readonly width: number;
  readonly height: number;
  readonly windowSize: number;
  readonly tilesPerRow: number;
  readonly tileRows: number;
  paint: GpuTexture;
  height_: GpuTexture;
  phys: GpuTexture;
  readonly substrate: GpuTexture;
  readonly shade: GpuTexture;
  readonly winPaint: GpuTexture;
  readonly winHeight: GpuTexture;
  readonly winPhys: GpuTexture;
  /** Bumped whenever state textures are replaced so bind groups can be rebuilt. */
  generation = 0;

  constructor(
    private readonly backend: GpuBackend,
    public spec: CanvasSpec,
  ) {
    this.width = spec.width;
    this.height = spec.height;
    this.windowSize = Math.min(WINDOW_MAX, Math.max(spec.width, spec.height));
    this.tilesPerRow = Math.ceil(spec.width / TILE_SIZE);
    this.tileRows = Math.ceil(spec.height / TILE_SIZE);
    const state = { storage: true, sampled: true, copySrc: true, copyDst: true };
    this.paint = backend.createTexture({
      label: 'paint',
      width: this.width,
      height: this.height,
      format: 'rgba16float',
      usage: state,
    });
    this.height_ = backend.createTexture({
      label: 'height',
      width: this.width,
      height: this.height,
      format: 'r32float',
      usage: state,
    });
    this.phys = backend.createTexture({
      label: 'phys',
      width: this.width,
      height: this.height,
      format: 'rgba16float',
      usage: state,
    });
    this.substrate = backend.createTexture({
      label: 'substrate',
      width: this.width,
      height: this.height,
      format: 'rgba8unorm',
      usage: { storage: true, sampled: true },
    });
    this.shade = backend.createTexture({
      label: 'shade',
      width: this.width,
      height: this.height,
      format: 'rgba16float',
      usage: { storage: true, sampled: true },
    });
    const win = { sampled: true, copyDst: true };
    this.winPaint = backend.createTexture({
      label: 'win-paint',
      width: this.windowSize,
      height: this.windowSize,
      format: 'rgba16float',
      usage: win,
    });
    this.winHeight = backend.createTexture({
      label: 'win-height',
      width: this.windowSize,
      height: this.windowSize,
      format: 'r32float',
      usage: win,
    });
    this.winPhys = backend.createTexture({
      label: 'win-phys',
      width: this.windowSize,
      height: this.windowSize,
      format: 'rgba16float',
      usage: win,
    });
  }

  get tileCount(): number {
    return this.tilesPerRow * this.tileRows;
  }

  /** Approximate GPU memory held by this state, in bytes. */
  get memoryBytes(): number {
    const px = this.width * this.height;
    const win = this.windowSize * this.windowSize;
    return (
      px * (bytesPerPixel.rgba16float * 3 + bytesPerPixel.r32float + bytesPerPixel.rgba8unorm) +
      win * (bytesPerPixel.rgba16float * 2 + bytesPerPixel.r32float)
    );
  }

  /** Clamp a rect to the canvas and to the working window. */
  clampToWindow(r: Rect): Rect {
    const c = clampRect(r, this.width, this.height);
    return { x: c.x, y: c.y, w: Math.min(c.w, this.windowSize), h: Math.min(c.h, this.windowSize) };
  }

  /** Copy `rect` of the state textures into the window at (0,0). */
  snapshot(
    rec: CommandRecorder,
    rect: Rect,
    planes: { paint?: boolean; height?: boolean; phys?: boolean } = {
      paint: true,
      height: true,
      phys: true,
    },
  ): void {
    if (rect.w <= 0 || rect.h <= 0) return;
    if (planes.paint)
      rec.copyTextureToTexture(this.paint, rect.x, rect.y, this.winPaint, 0, 0, rect.w, rect.h);
    if (planes.height)
      rec.copyTextureToTexture(this.height_, rect.x, rect.y, this.winHeight, 0, 0, rect.w, rect.h);
    if (planes.phys)
      rec.copyTextureToTexture(this.phys, rect.x, rect.y, this.winPhys, 0, 0, rect.w, rect.h);
  }

  /** Replace the state textures with fresh (zeroed) ones. */
  clear(): void {
    this.paint.destroy();
    this.height_.destroy();
    this.phys.destroy();
    const state = { storage: true, sampled: true, copySrc: true, copyDst: true };
    this.paint = this.backend.createTexture({
      label: 'paint',
      width: this.width,
      height: this.height,
      format: 'rgba16float',
      usage: state,
    });
    this.height_ = this.backend.createTexture({
      label: 'height',
      width: this.width,
      height: this.height,
      format: 'r32float',
      usage: state,
    });
    this.phys = this.backend.createTexture({
      label: 'phys',
      width: this.width,
      height: this.height,
      format: 'rgba16float',
      usage: state,
    });
    this.generation++;
  }

  tileRect(tile: number): Rect {
    const tx = tile % this.tilesPerRow;
    const ty = Math.floor(tile / this.tilesPerRow);
    return clampRect(
      { x: tx * TILE_SIZE, y: ty * TILE_SIZE, w: TILE_SIZE, h: TILE_SIZE },
      this.width,
      this.height,
    );
  }

  destroy(): void {
    for (const t of [
      this.paint,
      this.height_,
      this.phys,
      this.substrate,
      this.shade,
      this.winPaint,
      this.winHeight,
      this.winPhys,
    ])
      t.destroy();
  }
}

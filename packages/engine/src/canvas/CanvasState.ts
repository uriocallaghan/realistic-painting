/**
 * The physical surface on the GPU.
 *
 * State textures (full canvas size, one array layer per paint layer; the
 * simulation reads and writes only the active layer, `activeSlot`):
 *   paint     rgba16float  linear reflectance RGB of the paint film, A = coverage
 *   height    r32float     paint thickness in µm
 *   phys      rgba16float  wetness, binder (stroke/media.ts), roughness, hiding power of the film
 *   substrate rgba8unorm   relief, absorbency, tone, fibre connectivity (static, seeded)
 *   shade     rgba16float  normal.xy, ambient occlusion (derived, dirty-region updates)
 *
 * Plus a working window (≤ 1024²) that receives a snapshot of the region a
 * pass is about to modify, because storage textures cannot be read and written
 * in the same pass and full-size ping-pong would double the memory.
 */
import type { CanvasSpec } from '@linseed/schema';
import { TILE_SIZE } from '@linseed/schema';
import type { CommandRecorder, GpuBackend, GpuBuffer, GpuTexture } from '../gpu/Backend';
import { bytesPerPixel } from '../gpu/Backend';
import type { Rect } from './Rect';
import { clampRect } from './Rect';
import { WaterState } from './WaterState';

export const WINDOW_MAX = 1024;
/** Paint layers a painting can hold (layers.wgsl MAX_LAYERS). */
export const MAX_LAYERS = 8;

/** One visible entry of the layer stack, bottom to top. */
export interface StackEntry {
  slot: number;
  /** visibility × opacity, 0..1 */
  weight: number;
}

export interface SubstratePreset {
  periodPx: number;
  gesso: number;
  absorb: number;
  reliefUm: number;
  /** Scanned grounds: height-map texels per canvas pixel at 150 µm/px (public/textures/<id>.png). */
  scanScale?: number;
}

export const SUBSTRATE_PRESETS: Record<CanvasSpec['substratePreset'], SubstratePreset> = {
  'linen-fine': { periodPx: 4.5, gesso: 0.55, absorb: 0.35, reliefUm: 22 },
  'linen-medium': { periodPx: 6.5, gesso: 0.4, absorb: 0.4, reliefUm: 40 },
  'cotton-coarse': { periodPx: 9, gesso: 0.3, absorb: 0.5, reliefUm: 65 },
  'jute-coarse': { periodPx: 12, gesso: 0.2, absorb: 0.55, reliefUm: 90 },
  'oil-paper': { periodPx: 6, gesso: 1, absorb: 0.45, reliefUm: 14 },
  'panel-smooth': { periodPx: 6, gesso: 1, absorb: 0.2, reliefUm: 5 },
  'scan-linen-raw': { periodPx: 4, gesso: 0.3, absorb: 0.4, reliefUm: 38, scanScale: 1 },
  'scan-linen-fine': { periodPx: 5, gesso: 0.45, absorb: 0.35, reliefUm: 26, scanScale: 1.5 },
  'scan-canvas-heavy': { periodPx: 8, gesso: 0.3, absorb: 0.45, reliefUm: 60, scanScale: 0.75 },
  'scan-burlap': { periodPx: 13, gesso: 0.15, absorb: 0.55, reliefUm: 95, scanScale: 1 },
  'scan-paper': { periodPx: 9, gesso: 0, absorb: 0.45, reliefUm: 16, scanScale: 1.5 },
  'xuan-raw': { periodPx: 9, gesso: 0, absorb: 0.95, reliefUm: 10 },
  'xuan-sized': { periodPx: 9, gesso: 0, absorb: 0.12, reliefUm: 8 },
};

/** Grounds sampled from a scanned height map rather than generated. */
export function isScannedSubstrate(id: CanvasSpec['substratePreset']): boolean {
  return SUBSTRATE_PRESETS[id].scanScale !== undefined;
}

/** substrate.wgsl preset numbering. */
export const SUBSTRATE_INDEX: Record<CanvasSpec['substratePreset'], number> = {
  'linen-fine': 0,
  'linen-medium': 1,
  'cotton-coarse': 2,
  'panel-smooth': 3,
  'jute-coarse': 4,
  'oil-paper': 5,
  'scan-linen-raw': 6,
  'scan-linen-fine': 6,
  'scan-canvas-heavy': 6,
  'scan-burlap': 6,
  'scan-paper': 6,
  'xuan-raw': 7,
  'xuan-sized': 7,
};

/** deposit.wgsl GROUND: the ground every film colour is computed over. */
export const GROUND_REF: [number, number, number] = [0.82, 0.78, 0.7];

/** Linear reflectance of an sRGB hex colour (the primed ground). */
export function groundLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
}

export class CanvasState {
  readonly width: number;
  readonly height: number;
  readonly windowSize: number;
  readonly tilesPerRow: number;
  readonly tileRows: number;
  /** Array layers allocated for paint layers (slots); grows on demand. */
  capacity: number;
  /** Slot the simulation, history snapshots and readbacks address. */
  activeSlot = 0;
  paint: GpuTexture;
  height_: GpuTexture;
  phys: GpuTexture;
  readonly substrate: GpuTexture;
  readonly shade: GpuTexture;
  /** Height of the active layer when the current stroke began (bristle_load.wgsl). */
  readonly strokeBase: GpuTexture;
  readonly winPaint: GpuTexture;
  readonly winHeight: GpuTexture;
  readonly winPhys: GpuTexture;
  /** Ink and water still moving in the paper of the active layer (stroke/wash.ts). */
  readonly water: WaterState;
  /** layers.wgsl LayerStack: what the renderer and the relief composite. */
  readonly stackUniform: GpuBuffer;
  private readonly stackData = new ArrayBuffer(80);
  /** Bumped whenever state textures are replaced so bind groups can be rebuilt. */
  generation = 0;

  constructor(
    private readonly backend: GpuBackend,
    public spec: CanvasSpec,
    capacity = 1,
  ) {
    this.capacity = capacity;
    this.width = spec.width;
    this.height = spec.height;
    this.windowSize = Math.min(WINDOW_MAX, Math.max(spec.width, spec.height));
    this.tilesPerRow = Math.ceil(spec.width / TILE_SIZE);
    this.tileRows = Math.ceil(spec.height / TILE_SIZE);
    const planes = this.createPlanes(capacity);
    this.paint = planes.paint;
    this.height_ = planes.height;
    this.phys = planes.phys;
    this.stackUniform = backend.createBuffer({
      label: 'layer-stack',
      size: 80,
      usage: { uniform: true, copyDst: true },
    });
    this.setStack([{ slot: 0, weight: 1 }]);
    this.substrate = backend.createTexture({
      label: 'substrate',
      width: this.width,
      height: this.height,
      format: 'rgba8unorm',
      usage: { storage: true, sampled: true },
    });
    this.strokeBase = backend.createTexture({
      label: 'stroke-base',
      width: this.width,
      height: this.height,
      format: 'r32float',
      usage: { sampled: true, copyDst: true },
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
    this.water = new WaterState(backend, this.width, this.height, this.windowSize);
  }

  private createPlanes(layers: number): {
    paint: GpuTexture;
    height: GpuTexture;
    phys: GpuTexture;
  } {
    const usage = { storage: true, sampled: true, copySrc: true, copyDst: true };
    const make = (label: string, format: 'rgba16float' | 'r32float') =>
      this.backend.createTexture({
        label,
        width: this.width,
        height: this.height,
        format,
        usage,
        layers,
      });
    return {
      paint: make('paint', 'rgba16float'),
      height: make('height', 'r32float'),
      phys: make('phys', 'rgba16float'),
    };
  }

  /** Make room for `capacity` layers, keeping the content of existing slots. */
  grow(capacity: number): void {
    if (capacity <= this.capacity) return;
    const next = this.createPlanes(capacity);
    const old = { paint: this.paint, height: this.height_, phys: this.phys };
    const rec = this.backend.beginCommands('grow-layers');
    for (let l = 0; l < this.capacity; l++) {
      rec.copyTextureToTexture(this.paint, 0, 0, next.paint, 0, 0, this.width, this.height, l, l);
      rec.copyTextureToTexture(
        this.height_,
        0,
        0,
        next.height,
        0,
        0,
        this.width,
        this.height,
        l,
        l,
      );
      rec.copyTextureToTexture(this.phys, 0, 0, next.phys, 0, 0, this.width, this.height, l, l);
    }
    void rec.submit().then(() => {
      old.paint.destroy();
      old.height.destroy();
      old.phys.destroy();
    });
    this.paint = next.paint;
    this.height_ = next.height;
    this.phys = next.phys;
    this.capacity = capacity;
    this.generation++;
  }

  /** Zero one slot (a new or reused layer). */
  clearSlot(slot: number): void {
    const rows = Math.min(this.height, 128);
    const zero = new Uint8Array(this.width * 8 * rows);
    for (let y = 0; y < this.height; y += rows) {
      const h = Math.min(rows, this.height - y);
      this.backend.writeTexture(this.paint, 0, y, this.width, h, zero, this.width * 8, slot);
      this.backend.writeTexture(this.height_, 0, y, this.width, h, zero, this.width * 4, slot);
      this.backend.writeTexture(this.phys, 0, y, this.width, h, zero, this.width * 8, slot);
    }
  }

  /** Which slots are composited, in order, and how strongly. */
  setStack(entries: readonly StackEntry[]): void {
    const n = Math.min(entries.length, MAX_LAYERS);
    const u = new Uint32Array(this.stackData, 0, 12);
    const f = new Float32Array(this.stackData, 48, 8);
    u.fill(0);
    f.fill(0);
    u[0] = n;
    for (let i = 0; i < n; i++) {
      u[4 + i] = entries[i]!.slot;
      f[i] = Math.min(1, Math.max(0, entries[i]!.weight));
    }
    this.backend.writeBuffer(this.stackUniform, 0, new Uint8Array(this.stackData));
  }

  /** Point the simulation at another slot. */
  setActiveSlot(slot: number): void {
    if (slot === this.activeSlot) return;
    this.activeSlot = slot;
    this.generation++;
  }

  get tileCount(): number {
    return this.tilesPerRow * this.tileRows;
  }

  /** Approximate GPU memory held by this state, in bytes. */
  get memoryBytes(): number {
    const px = this.width * this.height;
    const win = this.windowSize * this.windowSize;
    return (
      px *
        (this.capacity * (bytesPerPixel.rgba16float * 2 + bytesPerPixel.r32float) +
          bytesPerPixel.rgba16float +
          bytesPerPixel.rgba8unorm +
          bytesPerPixel.r32float) +
      win * (bytesPerPixel.rgba16float * 2 + bytesPerPixel.r32float) +
      this.water.memoryBytes
    );
  }

  /** Clamp a rect to the canvas and to the working window. */
  clampToWindow(r: Rect): Rect {
    const c = clampRect(r, this.width, this.height);
    return { x: c.x, y: c.y, w: Math.min(c.w, this.windowSize), h: Math.min(c.h, this.windowSize) };
  }

  /** Remember the active layer's film as the stroke about to start finds it. */
  captureStrokeBase(rec: CommandRecorder): void {
    rec.copyTextureToTexture(
      this.height_,
      0,
      0,
      this.strokeBase,
      0,
      0,
      this.width,
      this.height,
      this.activeSlot,
      0,
    );
  }

  /** Copy `rect` of the active (or given) slot into the window at (0,0). */
  snapshot(
    rec: CommandRecorder,
    rect: Rect,
    planes: { paint?: boolean; height?: boolean; phys?: boolean } = {
      paint: true,
      height: true,
      phys: true,
    },
    slot = this.activeSlot,
  ): void {
    if (rect.w <= 0 || rect.h <= 0) return;
    const { x, y, w, h } = rect;
    if (planes.paint)
      rec.copyTextureToTexture(this.paint, x, y, this.winPaint, 0, 0, w, h, slot, 0);
    if (planes.height)
      rec.copyTextureToTexture(this.height_, x, y, this.winHeight, 0, 0, w, h, slot, 0);
    if (planes.phys) rec.copyTextureToTexture(this.phys, x, y, this.winPhys, 0, 0, w, h, slot, 0);
  }

  /** Replace the state textures with fresh (zeroed) ones holding `capacity` layers. */
  clear(capacity = this.capacity): void {
    this.paint.destroy();
    this.height_.destroy();
    this.phys.destroy();
    const planes = this.createPlanes(capacity);
    this.paint = planes.paint;
    this.height_ = planes.height;
    this.phys = planes.phys;
    this.capacity = capacity;
    this.activeSlot = 0;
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
      this.strokeBase,
      this.winPaint,
      this.winHeight,
      this.winPhys,
    ])
      t.destroy();
    this.water.destroy();
    this.stackUniform.destroy();
  }
}

/**
 * Water and ink still moving in the paper (stroke/wash.ts), for the active layer only. Ink dries in
 * seconds, so none of this is saved or kept in the undo history: before anything that needs a settled
 * surface (undo, another layer, saving a new document) the wash is run to the end.
 *
 * One texel holds the whole state of a pixel, so a wash step reads each neighbour once (wash.wgsl
 * wash_unpack):
 *
 *   rgba32uint  x W water µm, y S suspended ink µm, z F caught ink not yet in the film µm (f32 bits:
 *               a step changes them by far less than half-float resolution),
 *               w masstone of that ink (√ rgb, 8 bits each) and its hiding / 4 (8 bits)
 *
 * The wash steps ping-pong between `water` and `spare`; every frame ends with the state back in
 * `water`, which is what the renderer and the brushes read. `win` is the window-sized snapshot the
 * brushes read while they write `water`.
 */
import type { CommandRecorder, GpuBackend, GpuTexture } from '../gpu/Backend';
import { bytesPerPixel } from '../gpu/Backend';
import type { Rect } from './Rect';

export class WaterState {
  readonly water: GpuTexture;
  readonly spare: GpuTexture;
  readonly win: GpuTexture;

  constructor(
    private readonly backend: GpuBackend,
    readonly width: number,
    readonly height: number,
    readonly windowSize: number,
  ) {
    const usage = { storage: true, sampled: true, copySrc: true, copyDst: true };
    const make = (label: string, w: number, h: number) =>
      backend.createTexture({ label, width: w, height: h, format: 'rgba32uint', usage });
    this.water = make('water', width, height);
    this.spare = make('water-spare', width, height);
    this.win = make('win-water', windowSize, windowSize);
  }

  /** Copy `rect` of the wash into the window at (0,0). */
  snapshot(rec: CommandRecorder, rect: Rect): void {
    if (rect.w <= 0 || rect.h <= 0) return;
    const { x, y, w, h } = rect;
    rec.copyTextureToTexture(this.water, x, y, this.win, 0, 0, w, h, 0, 0);
  }

  /** Dry paper everywhere (a new or loaded painting). */
  clear(): void {
    const rows = Math.min(this.height, 128);
    const zero = new Uint8Array(this.width * 16 * rows);
    for (const t of [this.water, this.spare]) {
      for (let y = 0; y < this.height; y += rows) {
        const h = Math.min(rows, this.height - y);
        this.backend.writeTexture(t, 0, y, this.width, h, zero, this.width * 16);
      }
    }
  }

  get memoryBytes(): number {
    return (
      (2 * this.width * this.height + this.windowSize * this.windowSize) *
      bytesPerPixel.rgba32uint
    );
  }

  destroy(): void {
    for (const t of [this.water, this.spare, this.win]) t.destroy();
  }
}

/**
 * Undo/redo as exact GPU tile snapshots.
 *
 * Before a stroke first touches a tile, the tile is copied into an atlas
 * ("pre"); when the stroke ends every touched tile is copied again ("post").
 * Undo and redo are then plain texture copies — exact, instant, and
 * independent of simulation determinism. Memory is bounded by a slot budget;
 * the oldest strokes lose their snapshots first.
 */
import { TILE_SIZE } from '@linseed/schema';
import type { CommandRecorder, GpuBackend, GpuTexture } from '../gpu/Backend';
import type { CanvasState } from '../canvas/CanvasState';
import type { Rect } from '../canvas/Rect';
import { tilesInRect, unionRect } from '../canvas/Rect';

interface Record_ {
  /** paint layer slot the stroke changed */
  layer: number;
  tiles: number[];
  pre: number[];
  post: number[];
}

export class TileHistory {
  private readonly cols: number;
  private readonly aPaint: GpuTexture;
  private readonly aHeight: GpuTexture;
  private readonly aPhys: GpuTexture;
  private readonly free: number[] = [];
  private readonly undoStack: Record_[] = [];
  private readonly redoStack: Record_[] = [];
  private current: Record_ | null = null;
  private currentSet = new Set<number>();
  private overflow = false;
  readonly budget: number;

  constructor(
    private readonly backend: GpuBackend,
    private readonly canvas: CanvasState,
    budgetTiles: number,
  ) {
    const maxDim = backend.caps.limits.maxTextureDimension2D;
    const maxCols = Math.floor(maxDim / TILE_SIZE);
    let cols = Math.ceil(Math.sqrt(budgetTiles));
    cols = Math.min(cols, maxCols);
    this.cols = cols;
    this.budget = cols * cols;
    const size = cols * TILE_SIZE;
    const usage = { copySrc: true, copyDst: true };
    this.aPaint = backend.createTexture({
      label: 'history-paint',
      width: size,
      height: size,
      format: 'rgba16float',
      usage,
    });
    this.aHeight = backend.createTexture({
      label: 'history-height',
      width: size,
      height: size,
      format: 'r32float',
      usage,
    });
    this.aPhys = backend.createTexture({
      label: 'history-phys',
      width: size,
      height: size,
      format: 'rgba16float',
      usage,
    });
    for (let i = this.budget - 1; i >= 0; i--) this.free.push(i);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0 && this.current === null;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0 && this.current === null;
  }
  get usedSlots(): number {
    return this.budget - this.free.length;
  }
  get memoryBytes(): number {
    const px = this.cols * TILE_SIZE;
    return px * px * (8 + 4 + 8);
  }

  private slotOrigin(slot: number): [number, number] {
    return [(slot % this.cols) * TILE_SIZE, Math.floor(slot / this.cols) * TILE_SIZE];
  }

  private alloc(): number | null {
    if (this.free.length === 0) {
      // Free the redo stack first, then the oldest undo records.
      while (this.free.length === 0 && this.redoStack.length) this.release(this.redoStack.pop()!);
      while (this.free.length === 0 && this.undoStack.length) this.release(this.undoStack.shift()!);
    }
    return this.free.pop() ?? null;
  }

  private release(r: Record_): void {
    for (const s of r.pre) this.free.push(s);
    for (const s of r.post) this.free.push(s);
  }

  private copyToAtlas(rec: CommandRecorder, tile: number, slot: number, layer: number): void {
    const r = this.canvas.tileRect(tile);
    const [ax, ay] = this.slotOrigin(slot);
    const c = this.canvas;
    rec.copyTextureToTexture(c.paint, r.x, r.y, this.aPaint, ax, ay, r.w, r.h, layer, 0);
    rec.copyTextureToTexture(c.height_, r.x, r.y, this.aHeight, ax, ay, r.w, r.h, layer, 0);
    rec.copyTextureToTexture(c.phys, r.x, r.y, this.aPhys, ax, ay, r.w, r.h, layer, 0);
  }

  private copyFromAtlas(rec: CommandRecorder, tile: number, slot: number, layer: number): void {
    const r = this.canvas.tileRect(tile);
    const [ax, ay] = this.slotOrigin(slot);
    const c = this.canvas;
    rec.copyTextureToTexture(this.aPaint, ax, ay, c.paint, r.x, r.y, r.w, r.h, 0, layer);
    rec.copyTextureToTexture(this.aHeight, ax, ay, c.height_, r.x, r.y, r.w, r.h, 0, layer);
    rec.copyTextureToTexture(this.aPhys, ax, ay, c.phys, r.x, r.y, r.w, r.h, 0, layer);
  }

  /** Start recording a stroke on the active layer. */
  beginStroke(): void {
    while (this.redoStack.length) this.release(this.redoStack.pop()!);
    this.current = { layer: this.canvas.activeSlot, tiles: [], pre: [], post: [] };
    this.currentSet = new Set();
    this.overflow = false;
  }

  /** Snapshot tiles of `rect` that this stroke has not touched yet. Call before modifying them. */
  markDirty(rec: CommandRecorder, rect: Rect): void {
    const cur = this.current;
    if (!cur) return;
    for (const tile of tilesInRect(
      rect,
      TILE_SIZE,
      this.canvas.tilesPerRow,
      this.canvas.tileRows,
    )) {
      if (this.currentSet.has(tile)) continue;
      this.currentSet.add(tile);
      cur.tiles.push(tile);
      if (this.overflow) continue;
      const slot = this.alloc();
      if (slot === null) {
        this.overflow = true;
        continue;
      }
      cur.pre.push(slot);
      this.copyToAtlas(rec, tile, slot, cur.layer);
    }
  }

  /** Returns the tiles the stroke touched. */
  endStroke(rec: CommandRecorder): number[] {
    const cur = this.current;
    this.current = null;
    if (!cur) return [];
    if (!this.overflow) {
      for (const tile of cur.tiles) {
        const slot = this.alloc();
        if (slot === null || cur.pre.length !== cur.tiles.length) {
          this.overflow = true;
          break;
        }
        cur.post.push(slot);
        this.copyToAtlas(rec, tile, slot, cur.layer);
      }
    }
    if (this.overflow) {
      // Snapshots are incomplete: the history before this point is no longer
      // consistent, so drop it rather than restore a wrong state.
      this.release(cur);
      while (this.undoStack.length) this.release(this.undoStack.pop()!);
    } else if (cur.tiles.length === 0) {
      // Nothing was touched: not an undo step.
      this.release(cur);
    } else {
      this.undoStack.push(cur);
    }
    return cur.tiles;
  }

  /** Restore the last stroke's "before" tiles; returns the region and the layer it was on. */
  undo(rec: CommandRecorder): { rect: Rect; layer: number } | null {
    const r = this.undoStack.pop();
    if (!r) return null;
    let rect: Rect | null = null;
    r.tiles.forEach((tile, i) => {
      this.copyFromAtlas(rec, tile, r.pre[i]!, r.layer);
      rect = unionRect(rect, this.canvas.tileRect(tile));
    });
    this.redoStack.push(r);
    return rect ? { rect, layer: r.layer } : null;
  }

  redo(rec: CommandRecorder): { rect: Rect; layer: number } | null {
    const r = this.redoStack.pop();
    if (!r) return null;
    let rect: Rect | null = null;
    r.tiles.forEach((tile, i) => {
      this.copyFromAtlas(rec, tile, r.post[i]!, r.layer);
      rect = unionRect(rect, this.canvas.tileRect(tile));
    });
    this.undoStack.push(r);
    return rect ? { rect, layer: r.layer } : null;
  }

  /** Forget every stroke on `layer` (the layer was deleted or merged away). */
  dropLayer(layer: number): void {
    for (const stack of [this.undoStack, this.redoStack]) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i]!.layer !== layer) continue;
        this.release(stack[i]!);
        stack.splice(i, 1);
      }
    }
  }

  clear(): void {
    while (this.undoStack.length) this.release(this.undoStack.pop()!);
    while (this.redoStack.length) this.release(this.redoStack.pop()!);
    this.current = null;
  }

  destroy(): void {
    this.aPaint.destroy();
    this.aHeight.destroy();
    this.aPhys.destroy();
  }
}

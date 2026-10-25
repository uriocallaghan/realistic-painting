import { describe, expect, it } from 'vitest';
import { TileHistory } from '../../packages/engine/src/doc/TileHistory';
import type {
  CommandRecorder,
  GpuBackend,
  GpuTexture,
} from '../../packages/engine/src/gpu/Backend';
import type { CanvasState } from '../../packages/engine/src/canvas/CanvasState';

/** Minimal backend + canvas doubles: enough to exercise slot bookkeeping. */
function fakeBackend(): GpuBackend & { copies: string[] } {
  const copies: string[] = [];
  const tex = (label: string, w: number, h: number): GpuTexture => ({
    label,
    width: w,
    height: h,
    format: 'rgba16float',
    layers: 1,
    destroy() {},
  });
  return {
    kind: 'webgpu',
    copies,
    caps: {
      limits: {
        maxTextureDimension2D: 8192,
        maxStorageBufferBindingSize: 0,
        maxBufferSize: 0,
        maxComputeWorkgroupsPerDimension: 65535,
        maxStorageTexturesPerShaderStage: 4,
      },
      timestampQuery: false,
      shaderF16: false,
      adapter: { vendor: '', architecture: '', description: '', isFallback: false },
    },
    surfaceFormat: 'bgra8unorm',
    diagnostics: { events: [], errorCount: 0 },
    createTexture: (d) => tex(d.label, d.width, d.height),
    createBuffer: () => ({ label: '', size: 0, destroy() {} }),
    createSampler: () => ({ label: '' }),
    writeBuffer() {},
    writeTexture() {},
    createComputePipeline: () => ({ label: '' }),
    createRenderPipeline: () => ({ label: '' }),
    createBindGroup: () => ({ label: '' }),
    beginCommands: () => recorder(copies),
    readBuffer: async () => new ArrayBuffer(0),
    configureSurface() {},
    onLost() {},
    destroy() {},
  };
}

function recorder(copies: string[]): CommandRecorder {
  return {
    compute() {},
    copyTextureToTexture(src, sx, sy, dst, dx, dy, w, h) {
      copies.push(`${src.label}(${sx},${sy})->${dst.label}(${dx},${dy}) ${w}x${h}`);
    },
    copyTextureToBuffer() {},
    copyBufferToBuffer() {},
    render() {},
    submit: async () => null,
  };
}

function fakeCanvas(): CanvasState {
  const t = (label: string): GpuTexture => ({
    label,
    width: 256,
    height: 256,
    format: 'rgba16float',
    layers: 1,
    destroy() {},
  });
  return {
    width: 256,
    height: 256,
    tilesPerRow: 4,
    tileRows: 4,
    paint: t('paint'),
    height_: t('height'),
    phys: t('phys'),
    activeSlot: 0,
    tileRect: (tile: number) => ({
      x: (tile % 4) * 64,
      y: Math.floor(tile / 4) * 64,
      w: 64,
      h: 64,
    }),
  } as unknown as CanvasState;
}

describe('tile history', () => {
  it('snapshots a tile once per stroke and makes undo/redo exact copies', () => {
    const be = fakeBackend();
    const h = new TileHistory(be, fakeCanvas(), 64);
    h.beginStroke();
    const rec = be.beginCommands('x');
    h.markDirty(rec, { x: 0, y: 0, w: 70, h: 10 }); // tiles 0 and 1
    h.markDirty(rec, { x: 0, y: 0, w: 10, h: 10 }); // tile 0 again → no new copy
    expect(be.copies.filter((c) => c.startsWith('paint('))).toHaveLength(2);
    const tiles = h.endStroke(rec);
    expect(tiles).toEqual([0, 1]);
    expect(h.usedSlots).toBe(4); // pre + post for 2 tiles
    expect(h.canUndo).toBe(true);
    expect(h.canRedo).toBe(false);
    be.copies.length = 0;
    const rect = h.undo(rec);
    expect(rect).toEqual({ rect: { x: 0, y: 0, w: 128, h: 64 }, layer: 0 });
    expect(be.copies.filter((c) => c.includes('->paint('))).toHaveLength(2);
    expect(h.canRedo).toBe(true);
    expect(h.redo(rec)).toEqual({ rect: { x: 0, y: 0, w: 128, h: 64 }, layer: 0 });
  });

  it('does not record strokes that touched nothing', () => {
    const be = fakeBackend();
    const h = new TileHistory(be, fakeCanvas(), 64);
    h.beginStroke();
    expect(h.endStroke(be.beginCommands('x'))).toEqual([]);
    expect(h.canUndo).toBe(false);
    expect(h.usedSlots).toBe(0);
  });

  it('evicts the oldest strokes when the slot budget is exhausted', () => {
    const be = fakeBackend();
    const h = new TileHistory(be, fakeCanvas(), 16); // 16 slots = 8 tiles of pre+post
    const rec = be.beginCommands('x');
    for (let i = 0; i < 6; i++) {
      h.beginStroke();
      h.markDirty(rec, { x: (i % 4) * 64, y: 0, w: 64, h: 64 }); // 1 tile each → 2 slots
      h.endStroke(rec);
    }
    expect(h.usedSlots).toBeLessThanOrEqual(16);
    let undos = 0;
    while (h.canUndo) {
      h.undo(rec);
      undos++;
    }
    expect(undos).toBeGreaterThanOrEqual(6); // budget held everything? 6×2=12 ≤ 16
    for (let i = 0; i < 20; i++) {
      h.beginStroke();
      h.markDirty(rec, { x: 0, y: 0, w: 256, h: 64 }); // 4 tiles → 8 slots
      h.endStroke(rec);
    }
    expect(h.usedSlots).toBeLessThanOrEqual(16);
    expect(h.canUndo).toBe(true);
  });

  it('a new stroke clears the redo stack and frees its slots', () => {
    const be = fakeBackend();
    const h = new TileHistory(be, fakeCanvas(), 64);
    const rec = be.beginCommands('x');
    h.beginStroke();
    h.markDirty(rec, { x: 0, y: 0, w: 10, h: 10 });
    h.endStroke(rec);
    h.undo(rec);
    expect(h.canRedo).toBe(true);
    h.beginStroke();
    h.markDirty(rec, { x: 64, y: 0, w: 10, h: 10 });
    h.endStroke(rec);
    expect(h.canRedo).toBe(false);
    expect(h.usedSlots).toBe(2);
  });
  it('forgets the strokes of a deleted layer and keeps the others', () => {
    const be = fakeBackend();
    const canvas = fakeCanvas() as unknown as { activeSlot: number };
    const h = new TileHistory(be, canvas as unknown as CanvasState, 64);
    for (const layer of [0, 1, 0]) {
      canvas.activeSlot = layer;
      h.beginStroke();
      const rec = be.beginCommands('x');
      h.markDirty(rec, { x: 0, y: 0, w: 10, h: 10 });
      h.endStroke(rec);
    }
    const before = h.usedSlots;
    h.dropLayer(1);
    expect(h.usedSlots).toBe(before - 2);
    const rec = be.beginCommands('x');
    expect(h.undo(rec)?.layer).toBe(0);
    expect(h.undo(rec)?.layer).toBe(0);
    expect(h.canUndo).toBe(false);
  });
});

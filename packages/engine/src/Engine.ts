/**
 * Engine — the public facade of the painting core.
 *
 * Owns the GPU backend, the physical canvas state, the simulation pipeline, the
 * renderer, undo history and persistence. The UI only talks to this class.
 * No React in here; the app drives `frame()` from requestAnimationFrame.
 */
import type {
  BrushLoad,
  CanvasSpec,
  PaintingDocument,
  Stroke,
  StrokeSample,
  StudioLight,
} from '@linseed/schema';
import { TILE_SIZE, createEmptyDocument, cryptoId } from '@linseed/schema';
import type {
  GpuBackend,
  GpuCapabilities,
  GpuTexture,
  RenderTarget,
  TextureFormat,
} from './gpu/Backend';
import { WebGpuBackend } from './gpu/webgpu/WebGpuBackend';
import { CanvasState } from './canvas/CanvasState';
import type { Rect } from './canvas/Rect';
import { clampRect, expandRect, tilesInRect, unionRect } from './canvas/Rect';
import { Pipeline, MAX_SUBSTEPS_PER_BATCH } from './stroke/Pipeline';
import { DEFAULT_SIM_PARAMS, type SimParams } from './stroke/SimParams';
import { StrokeScheduler } from './stroke/StrokeScheduler';
import {
  BrushSimulator,
  SPLAT_FLOATS,
  initialBristleState,
  type Substep,
} from './brush/BristleModel';
import { brushById, type BrushPreset } from './brush/presets';
import {
  pigmentModels,
  kmLite as kmLiteDefault,
  type PigmentModel,
  type RGB,
} from './pigment/PigmentModel';
import { Renderer, type ViewMode, type ViewTransform } from './render/Renderer';
import { TileHistory } from './doc/TileHistory';
import { StorageFullError, type Persistence, type TilePlanes } from './doc/Persistence';
import { hashString } from './util/random';

export const ENGINE_VERSION = 1;

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  pigmentModel?: PigmentModel['id'];
  /** Undo budget in 64×64 tiles (each tile costs 80 KB of GPU memory). */
  historyBudgetTiles?: number;
  persistence?: Persistence | null;
  params?: Partial<SimParams>;
  /** Initial document; a new one is created when omitted. */
  document?: PaintingDocument;
  /** Render into an offscreen texture instead of the canvas swapchain (headless tests). */
  offscreen?: boolean;
}

export interface EngineStats {
  fps: number;
  frameMs: number;
  gpuPassMs: Record<string, number>;
  splatsPerFrame: number;
  pendingSubsteps: number;
  gpuMemoryBytes: number;
  historySlots: number;
  historyBudget: number;
  documentTime: number;
  lastBatchRect: Rect | null;
}

export interface StrokeStart {
  brushId: string;
  size: number;
  load: BrushLoad;
}

type Listener = () => void;

export class Engine {
  backend: GpuBackend;
  caps: GpuCapabilities;
  doc: PaintingDocument;
  private _view: ViewTransform = { scale: 1, rotation: 0, tx: 0, ty: 0 };
  private _viewMode: ViewMode = 'rendered';
  private _exposure = 1.0;
  private _background: [number, number, number] = [0.105, 0.105, 0.11];
  /** Set when something visible changed; idle frames are skipped entirely (battery). */
  private dirty = true;
  /** When true, per-pass GPU timings are collected (costs a little). */
  collectTimings = false;
  readonly stats: EngineStats = {
    fps: 0,
    frameMs: 0,
    gpuPassMs: {},
    splatsPerFrame: 0,
    pendingSubsteps: 0,
    gpuMemoryBytes: 0,
    historySlots: 0,
    historyBudget: 0,
    documentTime: 0,
    lastBatchRect: null,
  };

  private canvasState: CanvasState;
  private pipeline: Pipeline;
  private renderer: Renderer;
  private history: TileHistory;
  private readonly scheduler: StrokeScheduler;
  private sim: BrushSimulator | null = null;
  private activeStroke: Stroke | null = null;
  private activePreset: BrushPreset | null = null;
  private strokeRect: Rect | null = null;
  private splatScratch = new Float32Array(256 * MAX_SUBSTEPS_PER_BATCH * SPLAT_FLOATS);
  private stepDsScratch = new Float32Array(MAX_SUBSTEPS_PER_BATCH);
  private surfaceW = 1;
  private surfaceH = 1;
  private readonly offscreen: boolean;
  private frameTex: GpuTexture | null = null;
  private lastNow = 0;
  private frameTimes: number[] = [];
  private listeners = new Map<string, Set<Listener>>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private tileRev = 0;
  private destroyed = false;
  private lostReason: string | null = null;

  private constructor(
    backend: GpuBackend,
    private readonly canvasEl: HTMLCanvasElement,
    private readonly persistence: Persistence | null,
    doc: PaintingDocument,
    private readonly historyBudget: number,
    pigment: PigmentModel,
    params: SimParams,
    offscreen = false,
  ) {
    this.offscreen = offscreen;
    this.backend = backend;
    this.caps = backend.caps;
    this.doc = doc;
    this.scheduler = new StrokeScheduler({
      spacing: params.spacing,
      maxPerFrame: params.maxSubstepsPerFrame,
    });
    this.canvasState = new CanvasState(backend, doc.canvas);
    this.pigmentModelRef = pigment;
    this.pipeline = new Pipeline(backend, this.canvasState, pigment, params);
    this.renderer = new Renderer(backend, this.canvasState);
    this.history = new TileHistory(backend, this.canvasState, historyBudget);
    backend.onLost((reason) => {
      this.lostReason = reason;
      this.emit('lost');
    });
  }

  static isSupported(): boolean {
    return WebGpuBackend.isSupported();
  }

  /** True when the browser can actually hand out a WebGPU adapter (not just the API surface). */
  static async hasAdapter(): Promise<boolean> {
    if (!WebGpuBackend.isSupported()) return false;
    try {
      return (await navigator.gpu.requestAdapter()) !== null;
    } catch {
      return false;
    }
  }

  static async create(opts: EngineOptions): Promise<Engine> {
    const backend = await WebGpuBackend.create({ canvas: opts.canvas });
    const params: SimParams = {
      ...DEFAULT_SIM_PARAMS,
      ...opts.params,
      passes: { ...DEFAULT_SIM_PARAMS.passes, ...opts.params?.passes },
    };
    const pigment = pigmentModels[opts.pigmentModel ?? 'km-lite'];
    const doc = opts.document ?? createEmptyDocument();
    const engine = new Engine(
      backend,
      opts.canvas,
      opts.persistence ?? null,
      doc,
      opts.historyBudgetTiles ?? 1024,
      pigment,
      params,
      opts.offscreen ?? false,
    );
    engine.pipeline.generateSubstrate();
    engine.pipeline.shadeAll();
    return engine;
  }

  /* ------------------------------------------------------------ events */

  on(event: 'change' | 'lost' | 'recovered' | 'saved' | 'storage-full', cb: Listener): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(cb);
    return () => set!.delete(cb);
  }

  private emit(event: string): void {
    this.listeners.get(event)?.forEach((cb) => cb());
  }

  get deviceLost(): string | null {
    return this.lostReason;
  }

  /**
   * After `device.lost` (iOS does this when the tab was backgrounded under
   * memory pressure): request a new device, rebuild every GPU resource and
   * restore the painting from local storage. The stroke in progress is lost.
   */
  async recover(): Promise<boolean> {
    if (!this.lostReason || this.destroyed) return false;
    try {
      const backend = await WebGpuBackend.create({ canvas: this.canvasEl });
      this.backend = backend;
      this.caps = backend.caps;
      backend.onLost((reason) => {
        this.lostReason = reason;
        this.emit('lost');
      });
      this.sim = null;
      this.activeStroke = null;
      this.activePreset = null;
      this.scheduler.reset();
      this.canvasState = new CanvasState(backend, this.doc.canvas);
      this.pipeline = new Pipeline(backend, this.canvasState, this.pigmentModelRef, this.params);
      this.renderer = new Renderer(backend, this.canvasState);
      this.history = new TileHistory(backend, this.canvasState, this.historyBudget);
      this.lostReason = null;
      this.lastNow = 0;
      this.frameTex = null;
      if (!this.offscreen) backend.configureSurface(this.surfaceW, this.surfaceH);
      const tiles = this.persistence ? await this.persistence.loadTiles(this.doc.id) : [];
      await this.installDocument(this.doc, tiles);
      this.emit('recovered');
      this.emit('change');
      return true;
    } catch (err) {
      console.error('[linseed] recovery failed', err);
      return false;
    }
  }

  /* ------------------------------------------------------------ config */

  get view(): ViewTransform {
    return this._view;
  }
  set view(v: ViewTransform) {
    this._view = v;
    this.dirty = true;
  }
  get viewMode(): ViewMode {
    return this._viewMode;
  }
  set viewMode(m: ViewMode) {
    this._viewMode = m;
    this.dirty = true;
  }
  get exposure(): number {
    return this._exposure;
  }
  set exposure(e: number) {
    this._exposure = e;
    this.dirty = true;
  }
  get background(): [number, number, number] {
    return this._background;
  }
  set background(c: [number, number, number]) {
    this._background = c;
    this.dirty = true;
  }
  /** Force a redraw on the next frame. */
  invalidate(): void {
    this.dirty = true;
  }

  /** Advance document time by `seconds` and run the drying passes for it (Lab scenes). */
  advanceTime(seconds: number): void {
    this.doc.documentTime += seconds * 1000;
    this.pipeline.tickDrying(seconds + 1, this.doc.documentTime / 1000);
    this.dirty = true;
  }

  get params(): SimParams {
    return this.pipeline.params;
  }

  setParams(p: Partial<SimParams>): void {
    this.pipeline.params = {
      ...this.pipeline.params,
      ...p,
      passes: { ...this.pipeline.params.passes, ...p.passes },
    };
    this.scheduler.opts.spacing = this.pipeline.params.spacing;
    this.scheduler.opts.maxPerFrame = this.pipeline.params.maxSubstepsPerFrame;
  }

  get pigmentModel(): PigmentModel {
    return this.pipeline.pigmentModel;
  }

  setPigmentModel(id: PigmentModel['id']): void {
    this.pigmentModelRef = pigmentModels[id];
    this.pipeline.setPigmentModel(pigmentModels[id]);
    this.dirty = true;
  }

  get light(): StudioLight {
    return this.doc.light;
  }

  setLight(light: Partial<StudioLight>): void {
    this.doc.light = { ...this.doc.light, ...light };
    this.dirty = true;
    this.scheduleDocSave();
  }

  get canvasWidth(): number {
    return this.canvasState.width;
  }
  get canvasHeight(): number {
    return this.canvasState.height;
  }

  resizeSurface(width: number, height: number): void {
    this.surfaceW = Math.max(1, width);
    this.surfaceH = Math.max(1, height);
    if (this.offscreen) {
      this.frameTex?.destroy();
      this.frameTex = null;
    } else {
      this.backend.configureSurface(this.surfaceW, this.surfaceH);
    }
    this.dirty = true;
  }

  private frameTarget(): { target: RenderTarget; format: TextureFormat } {
    if (!this.offscreen) return { target: { kind: 'surface' }, format: this.backend.surfaceFormat };
    if (!this.frameTex) {
      this.frameTex = this.backend.createTexture({
        label: 'frame',
        width: this.surfaceW,
        height: this.surfaceH,
        format: 'rgba8unorm',
        usage: { renderTarget: true, copySrc: true },
      });
    }
    return { target: { kind: 'texture', texture: this.frameTex }, format: 'rgba8unorm' };
  }

  /** The last rendered frame (offscreen mode only). */
  async readFrame(): Promise<{ width: number; height: number; data: Uint8ClampedArray } | null> {
    if (!this.offscreen) return null;
    const { target } = this.frameTarget();
    if (target.kind !== 'texture') return null;
    return Renderer.readTexture(this.backend, target.texture);
  }

  get diagnostics() {
    return this.backend.diagnostics;
  }

  /* ------------------------------------------------------------ frame */

  frame(nowMs: number): void {
    if (this.destroyed || this.lostReason) return;
    const t0 = performance.now();
    const dtWall = this.lastNow ? Math.min(0.1, Math.max(0, (nowMs - this.lastNow) / 1000)) : 0;
    this.lastNow = nowMs;
    this.doc.documentTime += dtWall * 1000;

    const timings: Promise<Map<string, number> | null>[] = [];
    let splats = 0;
    if (this.activeStroke && this.sim) {
      // Fast sweeps queue more substeps than one frame processes: catch up
      // with a second batch set rather than let the paint trail the pen.
      const steps = this.scheduler.take();
      splats = this.processSubsteps(steps, timings);
      if (this.scheduler.pending > this.scheduler.opts.maxPerFrame) {
        splats += this.processSubsteps(this.scheduler.take(), timings);
      }
      if (splats > 0) this.dirty = true;
    }
    if (this.pipeline.tickDrying(dtWall, this.doc.documentTime / 1000)) this.dirty = true;

    const s = this.stats;
    s.pendingSubsteps = this.scheduler.pending;
    s.documentTime = this.doc.documentTime;
    if (!this.dirty) {
      s.splatsPerFrame = 0;
      return;
    }
    this.dirty = false;

    const rec = this.backend.beginCommands('render', this.collectTimings);
    const ft = this.frameTarget();
    this.renderer.render(rec, {
      target: ft.target,
      targetFormat: ft.format,
      width: this.surfaceW,
      height: this.surfaceH,
      view: this.view,
      light: this.doc.light,
      mode: this.viewMode,
      exposure: this.exposure,
      background: this.background,
      timingLabel: 'render',
    });
    timings.push(rec.submit());

    const frameMs = performance.now() - t0;
    this.frameTimes.push(nowMs);
    while (this.frameTimes.length && this.frameTimes[0]! < nowMs - 1000) this.frameTimes.shift();
    s.fps = this.frameTimes.length;
    s.frameMs = s.frameMs * 0.9 + frameMs * 0.1;
    s.splatsPerFrame = splats;
    s.gpuMemoryBytes = this.canvasState.memoryBytes + this.history.memoryBytes;
    s.historySlots = this.history.usedSlots;
    s.historyBudget = this.history.budget;
    if (this.collectTimings) {
      void Promise.all(timings).then((maps) => {
        const acc: Record<string, number> = {};
        for (const m of maps) if (m) for (const [k, v] of m) acc[k] = (acc[k] ?? 0) + v;
        if (Object.keys(acc).length) {
          for (const k of Object.keys(acc))
            s.gpuPassMs[k] = (s.gpuPassMs[k] ?? acc[k]!) * 0.8 + acc[k]! * 0.2;
        }
      });
    }
  }

  private processSubsteps(
    steps: Substep[],
    timings: Promise<Map<string, number> | null>[],
  ): number {
    if (!this.sim || !this.activePreset) return 0;
    let splats = 0;
    for (let i = 0; i < steps.length; i += MAX_SUBSTEPS_PER_BATCH) {
      const chunk = steps.slice(i, i + MAX_SUBSTEPS_PER_BATCH);
      const geom = this.sim.step(chunk, this.splatScratch);
      if (!geom.count || !geom.bbox) continue;
      const stepDs = this.stepDsScratch;
      stepDs.fill(0);
      let dt = 0;
      for (let k = 0; k < chunk.length; k++) {
        stepDs[k] = chunk[k]!.ds;
        dt += chunk[k]!.dt;
      }
      const run = this.pipeline.runBatch(
        {
          geom: geom.data,
          count: geom.count,
          bbox: geom.bbox,
          stepDs,
          bristleCount: this.sim.layout.count,
          dt,
        },
        this.doc.documentTime / 1000,
        this.collectTimings,
        (rec, rect) => this.history.markDirty(rec, rect),
      );
      if (run) {
        splats += run.result.splats;
        this.strokeRect = unionRect(this.strokeRect, run.result.shadeRect);
        this.stats.lastBatchRect = run.result.rect;
        timings.push(run.timings);
      }
    }
    return splats;
  }

  /* ------------------------------------------------------------ strokes */

  get isPainting(): boolean {
    return this.activeStroke !== null;
  }

  beginStroke(start: StrokeStart, first: StrokeSample): void {
    if (this.activeStroke) this.endStroke();
    const preset = brushById(start.brushId);
    const size = Math.min(Math.max(start.size, preset.sizeRange[0]), preset.sizeRange[1]);
    const seed = (hashString(this.doc.id) ^ Math.imul(this.doc.undoCursor + 1, 0x9e3779b1)) >>> 0;
    this.sim = new BrushSimulator(preset, size, seed);
    this.sim.begin(first.x, first.y, first.azimuth);
    this.activePreset = preset;
    this.pipeline.beginStroke(preset, size, this.bristleState(preset, size, start.load));
    this.scheduler.reset();
    this.scheduler.push([first]);
    this.history.beginStroke();
    this.strokeRect = null;
    this.activeStroke = {
      id: cryptoId(),
      brushId: preset.id,
      size,
      seed,
      load: { ...start.load },
      startTime: this.doc.documentTime,
      samples: [first],
      engineVersion: ENGINE_VERSION,
    };
  }

  private bristleState(preset: BrushPreset, size: number, load: BrushLoad): Float32Array {
    return initialBristleState(preset, size, load, this.sim!.layout, this.pigment);
  }

  private get pigment(): PigmentModel {
    return this.pipeline.pigmentModel;
  }

  private pigmentModelRef: PigmentModel = kmLiteDefault;

  extendStroke(samples: readonly StrokeSample[]): void {
    if (!this.activeStroke) return;
    this.activeStroke.samples.push(...samples);
    this.scheduler.push(samples);
  }

  endStroke(): void {
    const stroke = this.activeStroke;
    if (!stroke) return;
    // Flush whatever input is still queued so the stroke is complete.
    const timings: Promise<Map<string, number> | null>[] = [];
    while (this.scheduler.pending) this.processSubsteps(this.scheduler.take(), timings);
    const rec = this.backend.beginCommands('end-stroke');
    const tiles = this.history.endStroke(rec);
    void rec.submit();
    this.pipeline.endStroke();
    this.sim = null;
    this.activePreset = null;
    this.activeStroke = null;
    if (tiles.length === 0 || this.strokeRect === null) {
      // The brush never touched the canvas (hover, zero pressure): nothing to record.
      return;
    }

    const doc = this.doc;
    doc.strokes.length = doc.undoCursor;
    doc.strokes.push(stroke);
    doc.undoCursor = doc.strokes.length;
    doc.modifiedAt = Date.now();
    void this.persistTiles(tiles);
    this.scheduleDocSave();
    this.emit('change');
  }

  /* ------------------------------------------------------------ undo */

  get canUndo(): boolean {
    return this.history.canUndo;
  }
  get canRedo(): boolean {
    return this.history.canRedo;
  }

  undo(): void {
    if (!this.history.canUndo) return;
    const rec = this.backend.beginCommands('undo');
    const rect = this.history.undo(rec);
    void rec.submit();
    if (rect) void this.pipeline.shade(expandRect(rect, 8));
    this.dirty = true;
    this.doc.undoCursor = Math.max(0, this.doc.undoCursor - 1);
    this.doc.modifiedAt = Date.now();
    if (rect)
      void this.persistTiles(
        tilesInRect(rect, TILE_SIZE, this.canvasState.tilesPerRow, this.canvasState.tileRows),
      );
    this.scheduleDocSave();
    this.emit('change');
  }

  redo(): void {
    if (!this.history.canRedo) return;
    const rec = this.backend.beginCommands('redo');
    const rect = this.history.redo(rec);
    void rec.submit();
    if (rect) void this.pipeline.shade(expandRect(rect, 8));
    this.dirty = true;
    this.doc.undoCursor = Math.min(this.doc.strokes.length, this.doc.undoCursor + 1);
    this.doc.modifiedAt = Date.now();
    if (rect)
      void this.persistTiles(
        tilesInRect(rect, TILE_SIZE, this.canvasState.tilesPerRow, this.canvasState.tileRows),
      );
    this.scheduleDocSave();
    this.emit('change');
  }

  /* ------------------------------------------------------------ documents */

  /** Start a fresh document (same size reuses the GPU state; a new size rebuilds it). */
  async newDocument(spec?: Partial<CanvasSpec>, title?: string): Promise<void> {
    if (this.activeStroke) this.endStroke();
    const doc = createEmptyDocument({ title, canvas: spec });
    await this.installDocument(doc, []);
    this.scheduleDocSave();
    this.emit('change');
  }

  /** Rename the current painting. */
  setTitle(title: string): void {
    const t = title.trim().slice(0, 80) || 'Untitled Painting';
    if (t === this.doc.title) return;
    this.doc.title = t;
    this.doc.modifiedAt = Date.now();
    this.scheduleDocSave();
    this.emit('change');
  }

  listDocuments() {
    return this.persistence ? this.persistence.listDocuments() : Promise.resolve([]);
  }

  /** Delete a painting from local storage. Deleting the current one starts a fresh canvas. */
  async deleteDocument(id: string): Promise<void> {
    if (!this.persistence) return;
    if (id === this.doc.id) {
      if (this.activeStroke) this.endStroke();
      await this.persistChain;
      await this.persistence.deleteDocument(id);
      await this.newDocument({ ...this.doc.canvas }, 'Untitled Painting');
      return;
    }
    await this.persistence.deleteDocument(id);
    this.emit('change');
  }

  async loadDocument(id: string): Promise<boolean> {
    if (!this.persistence) return false;
    if (this.activeStroke) this.endStroke();
    await this.persistChain;
    const doc = await this.persistence.loadDocument(id);
    if (!doc) return false;
    const tiles = await this.persistence.loadTiles(id);
    await this.installDocument(doc, tiles);
    this.emit('change');
    return true;
  }

  private async installDocument(doc: PaintingDocument, tiles: TilePlanes[]): Promise<void> {
    const same =
      doc.canvas.width === this.canvasState.width && doc.canvas.height === this.canvasState.height;
    this.doc = doc;
    this.history.clear();
    if (same) {
      this.canvasState.clear();
      // The substrate depends on the seed/preset: regenerate in place.
      this.canvasState.spec = doc.canvas;
    } else {
      this.pipeline.destroy();
      this.renderer.destroy();
      this.history.destroy();
      this.canvasState.destroy();
      this.canvasState = new CanvasState(this.backend, doc.canvas);
      this.pipeline = new Pipeline(this.backend, this.canvasState, this.pigment, this.params);
      this.renderer = new Renderer(this.backend, this.canvasState);
      this.history = new TileHistory(this.backend, this.canvasState, this.historyBudget);
    }
    this.pipeline.generateSubstrate();
    for (const t of tiles) {
      const r = this.canvasState.tileRect(t.tile);
      if (r.w !== t.w || r.h !== t.h) continue;
      if (
        t.paint.byteLength < 64 * 512 ||
        t.height.byteLength < 64 * 256 ||
        t.phys.byteLength < 64 * 512
      )
        continue;
      this.backend.writeTexture(
        this.canvasState.paint,
        r.x,
        r.y,
        r.w,
        r.h,
        new Uint8Array(t.paint),
        512,
      );
      this.backend.writeTexture(
        this.canvasState.height_,
        r.x,
        r.y,
        r.w,
        r.h,
        new Uint8Array(t.height),
        256,
      );
      this.backend.writeTexture(
        this.canvasState.phys,
        r.x,
        r.y,
        r.w,
        r.h,
        new Uint8Array(t.phys),
        512,
      );
    }
    this.pipeline.shadeAll();
    if (tiles.length) this.pipeline.assumeWet(doc.documentTime / 1000);
    this.dirty = true;
  }

  /* ------------------------------------------------------------ persistence */

  private scheduleDocSave(): void {
    if (!this.persistence) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.saveNow(), 500);
  }

  async saveNow(): Promise<void> {
    if (!this.persistence) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      await this.persistence.saveDocument(this.doc);
      await this.persistence.setMeta('lastDocId', this.doc.id);
      this.emit('saved');
    } catch (err) {
      if (err instanceof StorageFullError) this.emit('storage-full');
      else console.warn('[linseed] document save failed', err);
    }
  }

  /** Read tiles back from the GPU (three planes, raw bytes). */
  async readTiles(tiles: number[]): Promise<TilePlanes[]> {
    const out: TilePlanes[] = [];
    const CHUNK = 128;
    const TILE_BYTES = 64 * 512 + 64 * 256 + 64 * 512;
    for (let i = 0; i < tiles.length; i += CHUNK) {
      const part = tiles.slice(i, i + CHUNK);
      const staging = this.backend.createBuffer({
        label: 'tile-readback',
        size: part.length * TILE_BYTES,
        usage: { mapRead: true, copyDst: true },
      });
      const rec = this.backend.beginCommands('tile-readback');
      part.forEach((tile, k) => {
        const r = this.canvasState.tileRect(tile);
        const off = k * TILE_BYTES;
        rec.copyTextureToBuffer(this.canvasState.paint, r.x, r.y, r.w, r.h, staging, off, 512);
        rec.copyTextureToBuffer(
          this.canvasState.height_,
          r.x,
          r.y,
          r.w,
          r.h,
          staging,
          off + 64 * 512,
          256,
        );
        rec.copyTextureToBuffer(
          this.canvasState.phys,
          r.x,
          r.y,
          r.w,
          r.h,
          staging,
          off + 64 * 512 + 64 * 256,
          512,
        );
      });
      await rec.submit();
      const buf = await this.backend.readBuffer(staging, part.length * TILE_BYTES);
      staging.destroy();
      part.forEach((tile, k) => {
        const r = this.canvasState.tileRect(tile);
        const off = k * TILE_BYTES;
        out.push({
          tile,
          w: r.w,
          h: r.h,
          paint: buf.slice(off, off + 64 * 512),
          height: buf.slice(off + 64 * 512, off + 64 * 512 + 64 * 256),
          phys: buf.slice(off + 64 * 512 + 64 * 256, off + TILE_BYTES),
        });
      });
    }
    return out;
  }

  /**
   * Total paint volume on the canvas: the sum of the height plane in µm·px².
   * A physical quantity for tests (a heavier stroke deposits more volume).
   */
  async paintVolume(): Promise<number> {
    const all = Array.from({ length: this.canvasState.tileCount }, (_, i) => i);
    let sum = 0;
    for (const t of await this.readTiles(all)) {
      const h = new Float32Array(t.height);
      for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) sum += h[y * 64 + x]!;
    }
    return sum;
  }

  /** Tile autosaves are serialised so an older readback can never overwrite a newer one. */
  private persistChain: Promise<void> = Promise.resolve();

  private persistTiles(tiles: number[]): Promise<void> {
    if (!this.persistence || !tiles.length) return Promise.resolve();
    const docId = this.doc.id;
    const rev = ++this.tileRev;
    this.persistChain = this.persistChain.then(async () => {
      try {
        const planes = await this.readTiles(tiles);
        if (this.destroyed) return;
        await this.persistence!.saveTiles(docId, rev, planes);
      } catch (err) {
        if (err instanceof StorageFullError) this.emit('storage-full');
        else console.warn('[linseed] tile autosave failed', err);
      }
    });
    return this.persistChain;
  }

  /* ------------------------------------------------------------ export */

  exportPixels(): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
    return this.renderer.renderToPixels(this.doc.light, this.exposure);
  }

  /** Debug readback of a single pixel's physical state (Lab). */
  async probe(
    x: number,
    y: number,
  ): Promise<{
    height: number;
    wet: number;
    viscosity: number;
    roughness: number;
    hiding: number;
    coverage: number;
    rgb: RGB;
  } | null> {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.canvasState.width || py >= this.canvasState.height)
      return null;
    const staging = this.backend.createBuffer({
      label: 'probe',
      size: 256 * 3,
      usage: { mapRead: true, copyDst: true },
    });
    const rec = this.backend.beginCommands('probe');
    rec.copyTextureToBuffer(this.canvasState.paint, px, py, 1, 1, staging, 0, 256);
    rec.copyTextureToBuffer(this.canvasState.height_, px, py, 1, 1, staging, 256, 256);
    rec.copyTextureToBuffer(this.canvasState.phys, px, py, 1, 1, staging, 512, 256);
    await rec.submit();
    const buf = await this.backend.readBuffer(staging, 768);
    staging.destroy();
    const f16 = (u: number) => {
      const s = (u & 0x8000) >> 15;
      const e = (u & 0x7c00) >> 10;
      const f = u & 0x03ff;
      if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
      if (e === 0x1f) return f ? NaN : (s ? -1 : 1) * Infinity;
      return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
    };
    const p16 = new Uint16Array(buf, 0, 4);
    const h32 = new Float32Array(buf, 256, 1);
    const q16 = new Uint16Array(buf, 512, 4);
    return {
      rgb: [f16(p16[0]!), f16(p16[1]!), f16(p16[2]!)],
      coverage: f16(p16[3]!),
      height: h32[0]!,
      wet: f16(q16[0]!),
      viscosity: f16(q16[1]!),
      roughness: f16(q16[2]!),
      hiding: f16(q16[3]!),
    };
  }

  destroy(): void {
    this.destroyed = true;
    this.frameTex?.destroy();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.pipeline.destroy();
    this.renderer.destroy();
    this.history.destroy();
    this.canvasState.destroy();
    this.backend.destroy();
  }

  /** Expose the clamped canvas rect helper for the UI (fit-to-screen etc.). */
  static clampRect = clampRect;
}

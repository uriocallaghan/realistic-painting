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
  Layer,
  PaintingDocument,
  Stroke,
  StrokeSample,
  StudioLight,
} from '@linseed/schema';
import { BASE_LAYER_ID, TILE_SIZE, createEmptyDocument, cryptoId } from '@linseed/schema';
import type {
  GpuBackend,
  GpuCapabilities,
  GpuTexture,
  RenderTarget,
  TextureFormat,
} from './gpu/Backend';
import { WebGpuBackend } from './gpu/webgpu/WebGpuBackend';
import { CanvasState, MAX_LAYERS, groundLinear, isScannedSubstrate } from './canvas/CanvasState';
import type { Rect } from './canvas/Rect';
import { clampRect, expandRect, tilesInRect, unionRect } from './canvas/Rect';
import { Pipeline, MAX_SUBSTEPS_PER_BATCH } from './stroke/Pipeline';
import { IMPASTO_GAIN } from './stroke/constants';
import { DEFAULT_SIM_PARAMS, type SimParams } from './stroke/SimParams';
import { StrokeScheduler } from './stroke/StrokeScheduler';
import {
  BrushSimulator,
  SPLAT_FLOATS,
  initialBristleState,
  type Substep,
} from './brush/BristleModel';
import { brushById, hairScale, type BrushPreset } from './brush/presets';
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
  private _background: [number, number, number] = [0.006, 0.006, 0.006];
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
  /** Per substep of a batch: travel (px), then duration (s). */
  private stepDsScratch = new Float32Array(MAX_SUBSTEPS_PER_BATCH * 2);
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
  /** Array slot of every paint layer (engine-local, rebuilt on load). */
  private slotOf = new Map<string, number>();
  /** Tiles that hold paint, per slot: what a merge has to save. */
  private painted = new Map<number, Set<number>>();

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
    this.canvasState = new CanvasState(backend, doc.canvas, doc.layers.length);
    this.pigmentModelRef = pigment;
    this.pipeline = new Pipeline(backend, this.canvasState, pigment, params);
    this.renderer = new Renderer(backend, this.canvasState);
    this.history = new TileHistory(backend, this.canvasState, historyBudget);
    this.assignSlots();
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
    engine.refreshSubstrate();
    engine.syncLook();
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
      // Textures of the lost device are gone; scans are fetched again (from the HTTP cache).
      this.scans.clear();
      this.canvasState = new CanvasState(backend, this.doc.canvas, this.doc.layers.length);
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
    this.settleInk();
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
    // Depth and weave are baked into the normals: re-shade the whole canvas,
    // once per frame however many slider events arrive.
    if (this.syncLook()) this.reshadePending = true;
    this.dirty = true;
    this.scheduleDocSave();
  }

  private reshadePending = false;
  private flushReshade(): void {
    if (!this.reshadePending) return;
    this.reshadePending = false;
    this.pipeline.shadeAll();
  }

  /** Push the document's relief settings to the shade pass; true when they changed. */
  private syncLook(): boolean {
    const l = this.doc.light;
    const heightScale = (l.depth ?? 1) * IMPASTO_GAIN;
    const weave = l.weave ?? 1;
    const look = this.pipeline.look;
    if (look.heightScale === heightScale && look.weave === weave) return false;
    this.pipeline.look = { heightScale, weave };
    return true;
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
    this.flushReshade();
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
    if (this.pipeline.tickWash(dtWall, (rec, rect) => this.history.markDirty(rec, rect)))
      this.dirty = true;
    if (this.settling && !this.pipeline.washActive) {
      const s = this.settling;
      this.settling = null;
      this.closeStroke(s);
    }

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
      ground: groundLinear(this.doc.canvas.ground),
      scatterLen: this.params.scatterLen,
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
        stepDs[MAX_SUBSTEPS_PER_BATCH + k] = chunk[k]!.dt;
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
          substeps: chunk.length,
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
    // Painting into wet ink is the point: the previous stroke's record closes, the wash goes on and
    // what it changes from now on belongs to this stroke.
    if (this.settling) {
      const prev = this.settling;
      this.settling = null;
      this.closeStroke(prev);
    }
    // Painting on a hidden layer would be painting blind: show it.
    const layer = this.layerById(this.doc.activeLayer);
    if (layer && !layer.visible) this.updateLayer(layer.id, { visible: true });
    const preset = brushById(start.brushId);
    const size = Math.min(Math.max(start.size, preset.sizeRange[0]), preset.sizeRange[1]);
    const seed = (hashString(this.doc.id) ^ Math.imul(this.doc.undoCursor + 1, 0x9e3779b1)) >>> 0;
    this.sim = new BrushSimulator(preset, size, seed);
    this.sim.begin(first.x, first.y, first.azimuth);
    this.activePreset = preset;
    this.pipeline.beginStroke(preset, size, this.bristleState(preset, size, start.load), seed);
    // Thick hairs need fewer substeps: keep the per-hair overlap, not the px step.
    this.scheduler.opts.spacing = this.pipeline.params.spacing * hairScale(preset, size);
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
      layer: this.doc.activeLayer,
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
    this.pipeline.endStroke();
    this.sim = null;
    this.activePreset = null;
    this.activeStroke = null;
    // Ink keeps spreading after the brush lifts: the stroke's undo record stays open (and takes the
    // tiles the wash changes) until the paper is dry or something else needs a settled surface.
    if (this.pipeline.washActive) {
      this.settling = stroke;
      return;
    }
    this.closeStroke(stroke);
  }

  /** A finished stroke whose ink is still spreading; its undo record is still open. */
  private settling: Stroke | null = null;

  /** Close the stroke's undo record and keep it in the document. */
  private closeStroke(stroke: Stroke): void {
    const rec = this.backend.beginCommands('end-stroke');
    const tiles = this.history.endStroke(rec);
    void rec.submit();
    if (tiles.length === 0 || this.strokeRect === null) {
      // The brush never touched the canvas (hover, zero pressure): nothing to record.
      return;
    }

    const doc = this.doc;
    doc.strokes.length = doc.undoCursor;
    doc.strokes.push(stroke);
    doc.undoCursor = doc.strokes.length;
    doc.modifiedAt = Date.now();
    const slot = this.canvasState.activeSlot;
    for (const t of tiles) this.painted.get(slot)?.add(t);
    void this.persistTiles(tiles, slot);
    this.scheduleDocSave();
    this.emit('change');
  }

  /* ------------------------------------------------------------ undo */

  /** Run the ink wash to the end now and close the stroke it belonged to. */
  settleInk(): void {
    if (this.pipeline.washActive) {
      this.pipeline.finishWash((rec, rect) => this.history.markDirty(rec, rect));
      this.dirty = true;
    }
    if (this.settling) {
      const s = this.settling;
      this.settling = null;
      this.closeStroke(s);
    }
  }

  get canUndo(): boolean {
    return this.history.canUndo || this.settling !== null;
  }
  get canRedo(): boolean {
    return this.history.canRedo;
  }

  undo(): void {
    this.settleInk();
    if (!this.history.canUndo) return;
    const rec = this.backend.beginCommands('undo');
    const res = this.history.undo(rec);
    void rec.submit();
    if (res) {
      void this.pipeline.shade(expandRect(res.rect, 8));
      this.pipeline.assumeWet(this.doc.documentTime / 1000, [res.layer]);
    }
    this.dirty = true;
    this.doc.undoCursor = Math.max(0, this.doc.undoCursor - 1);
    this.doc.modifiedAt = Date.now();
    if (res)
      void this.persistTiles(
        tilesInRect(res.rect, TILE_SIZE, this.canvasState.tilesPerRow, this.canvasState.tileRows),
        res.layer,
      );
    this.scheduleDocSave();
    this.emit('change');
  }

  redo(): void {
    this.settleInk();
    if (!this.history.canRedo) return;
    const rec = this.backend.beginCommands('redo');
    const res = this.history.redo(rec);
    void rec.submit();
    if (res) {
      void this.pipeline.shade(expandRect(res.rect, 8));
      this.pipeline.assumeWet(this.doc.documentTime / 1000, [res.layer]);
    }
    this.dirty = true;
    this.doc.undoCursor = Math.min(this.doc.strokes.length, this.doc.undoCursor + 1);
    this.doc.modifiedAt = Date.now();
    if (res)
      void this.persistTiles(
        tilesInRect(res.rect, TILE_SIZE, this.canvasState.tilesPerRow, this.canvasState.tileRows),
        res.layer,
      );
    this.scheduleDocSave();
    this.emit('change');
  }

  /* ------------------------------------------------------------ layers */

  /** Most layers a painting can have (each costs ~20 bytes per canvas pixel of GPU memory). */
  readonly maxLayers = MAX_LAYERS;

  /** Paint layers, bottom to top. */
  get layers(): readonly Layer[] {
    return this.doc.layers;
  }

  /** The layer strokes go to. Wet paint only mixes with paint on the same layer. */
  get activeLayer(): string {
    return this.doc.activeLayer;
  }

  private layerById(id: string): Layer | undefined {
    return this.doc.layers.find((l) => l.id === id);
  }

  private layerOfSlot(slot: number): string | undefined {
    for (const [id, s] of this.slotOf) if (s === slot) return id;
    return undefined;
  }

  /** Give every layer of the document a slot, in order, and point the simulation at the active one. */
  private assignSlots(): void {
    this.slotOf.clear();
    this.painted.clear();
    this.doc.layers.forEach((l, i) => {
      this.slotOf.set(l.id, i);
      this.painted.set(i, new Set());
    });
    if (!this.slotOf.has(this.doc.activeLayer))
      this.doc.activeLayer = this.doc.layers[this.doc.layers.length - 1]!.id;
    this.canvasState.setActiveSlot(this.slotOf.get(this.doc.activeLayer)!);
    this.syncStack();
  }

  /** Tell the renderer and the relief which slots to composite, in order. */
  private syncStack(): void {
    this.canvasState.setStack(
      this.doc.layers.map((l) => ({
        slot: this.slotOf.get(l.id)!,
        weight: l.visible ? l.opacity : 0,
      })),
    );
    this.reshadePending = true;
    this.dirty = true;
  }

  private layersChanged(): void {
    this.syncStack();
    this.doc.modifiedAt = Date.now();
    this.scheduleDocSave();
    this.emit('change');
  }

  /** Add an empty layer above the active one and make it active. Null when the stack is full. */
  addLayer(): string | null {
    if (this.doc.layers.length >= MAX_LAYERS) return null;
    if (this.activeStroke) this.endStroke();
    this.settleInk();
    const used = new Set(this.slotOf.values());
    let slot = 0;
    while (used.has(slot)) slot++;
    if (slot >= this.canvasState.capacity) this.canvasState.grow(slot + 1);
    else this.canvasState.clearSlot(slot);
    const taken = new Set(this.doc.layers.map((l) => l.name));
    let k = this.doc.layers.length + 1;
    while (taken.has(`Layer ${k}`)) k++;
    const id = cryptoId();
    const at = this.doc.layers.findIndex((l) => l.id === this.doc.activeLayer) + 1;
    this.doc.layers.splice(at, 0, { id, name: `Layer ${k}`, visible: true, opacity: 1 });
    this.slotOf.set(id, slot);
    this.painted.set(slot, new Set());
    this.setActiveLayer(id);
    return id;
  }

  setActiveLayer(id: string): void {
    const slot = this.slotOf.get(id);
    if (slot === undefined) return;
    if (this.activeStroke) this.endStroke();
    this.settleInk();
    this.doc.activeLayer = id;
    this.canvasState.setActiveSlot(slot);
    this.layersChanged();
  }

  /** Rename, show/hide or fade a layer. */
  updateLayer(id: string, patch: Partial<Pick<Layer, 'name' | 'visible' | 'opacity'>>): void {
    const l = this.layerById(id);
    if (!l) return;
    if (patch.name !== undefined) l.name = patch.name.trim().slice(0, 40) || l.name;
    if (patch.visible !== undefined) l.visible = patch.visible;
    if (patch.opacity !== undefined) l.opacity = Math.min(1, Math.max(0, patch.opacity));
    this.layersChanged();
  }

  /** Move a layer to position `index` (0 = bottom). */
  moveLayer(id: string, index: number): void {
    const from = this.doc.layers.findIndex((l) => l.id === id);
    if (from < 0) return;
    const to = Math.min(this.doc.layers.length - 1, Math.max(0, index));
    if (to === from) return;
    const [l] = this.doc.layers.splice(from, 1);
    this.doc.layers.splice(to, 0, l!);
    this.layersChanged();
  }

  /** Delete a layer and its paint. The last layer cannot be deleted. */
  async deleteLayer(id: string): Promise<boolean> {
    const i = this.doc.layers.findIndex((l) => l.id === id);
    if (i < 0 || this.doc.layers.length <= 1) return false;
    if (this.activeStroke) this.endStroke();
    this.settleInk();
    const slot = this.slotOf.get(id)!;
    this.doc.layers.splice(i, 1);
    this.slotOf.delete(id);
    this.painted.delete(slot);
    this.history.dropLayer(slot);
    if (this.doc.activeLayer === id) {
      const next = this.doc.layers[Math.max(0, i - 1)]!;
      this.doc.activeLayer = next.id;
      this.canvasState.setActiveSlot(this.slotOf.get(next.id)!);
    }
    this.layersChanged();
    if (this.persistence) {
      await this.persistChain;
      await this.persistence.deleteLayerTiles(this.doc.id, id);
    }
    return true;
  }

  /**
   * Merge a layer into the one beneath it: the paint is combined as it is
   * seen (glazes tint, opaque paint covers) and the relief adds up. Undo
   * history of both layers is dropped. False when there is no layer below.
   */
  mergeDown(id: string): boolean {
    const i = this.doc.layers.findIndex((l) => l.id === id);
    if (i <= 0) return false;
    if (this.activeStroke) this.endStroke();
    this.settleInk();
    const top = this.doc.layers[i]!;
    const low = this.doc.layers[i - 1]!;
    const ts = this.slotOf.get(top.id)!;
    const ls = this.slotOf.get(low.id)!;
    this.pipeline.mergeLayers(ts, ls, top.visible ? top.opacity : 0);
    const tiles = new Set([...(this.painted.get(ts) ?? []), ...(this.painted.get(ls) ?? [])]);
    this.painted.set(ls, tiles);
    this.history.dropLayer(ts);
    this.history.dropLayer(ls);
    this.doc.layers.splice(i, 1);
    this.slotOf.delete(top.id);
    this.painted.delete(ts);
    if (this.doc.activeLayer === top.id || this.doc.activeLayer === low.id) {
      this.doc.activeLayer = low.id;
      this.canvasState.setActiveSlot(ls);
    }
    this.pipeline.assumeWet(this.doc.documentTime / 1000, [ls]);
    this.layersChanged();
    void this.persistTiles([...tiles], ls).then(() =>
      this.persistence?.deleteLayerTiles(this.doc.id, top.id),
    );
    return true;
  }

  /* ------------------------------------------------------------ canvas */

  /**
   * Change the ground of the current painting: canvas texture, primer colour
   * and imperfections. Size and aspect ratio need a new painting.
   */
  setGround(
    patch: Partial<Pick<CanvasSpec, 'substratePreset' | 'ground' | 'imperfections'>>,
  ): void {
    this.doc.canvas = { ...this.doc.canvas, ...patch };
    this.canvasState.spec = this.doc.canvas;
    if (patch.substratePreset !== undefined || patch.imperfections !== undefined)
      this.refreshSubstrate();
    this.reshadePending = true;
    this.dirty = true;
    this.doc.modifiedAt = Date.now();
    this.scheduleDocSave();
    this.emit('change');
  }

  /**
   * Regenerate the ground texture. A scanned ground needs its height map:
   * until it has been fetched the ground is drawn flat, then it is
   * regenerated and the whole surface reshaded.
   */
  private refreshSubstrate(): void {
    const id = this.doc.canvas.substratePreset;
    const scan = isScannedSubstrate(id) ? this.scans.get(id) : undefined;
    this.pipeline.setScan(scan ?? null);
    this.pipeline.generateSubstrate();
    if (!isScannedSubstrate(id) || scan) {
      this.substrateReady = Promise.resolve();
      return;
    }
    this.substrateReady = this.loadScan(id).then((tex) => {
      if (!tex || this.destroyed || this.doc.canvas.substratePreset !== id) return;
      this.pipeline.setScan(tex);
      this.pipeline.generateSubstrate();
      this.pipeline.shadeAll();
      this.dirty = true;
      this.emit('change');
    });
  }

  /** Resolves once the current ground is fully generated (scanned height map included). */
  substrateReady: Promise<void> = Promise.resolve();

  private scans = new Map<string, GpuTexture>();
  private scanLoads = new Map<string, Promise<GpuTexture | null>>();

  /** Fetch `textures/<id>.png` (a greyscale height map) into a GPU texture, once per device. */
  private loadScan(id: string): Promise<GpuTexture | null> {
    const pending = this.scanLoads.get(id);
    if (pending) return pending;
    const backend = this.backend;
    const load = (async () => {
      try {
        const res = await fetch(new URL(`textures/${id}.png`, document.baseURI));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bmp = await createImageBitmap(await res.blob(), {
          colorSpaceConversion: 'none',
          premultiplyAlpha: 'none',
        });
        const cv = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = cv.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(bmp, 0, 0);
        const px = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
        if (this.destroyed || backend !== this.backend) return null;
        const tex = backend.createTexture({
          label: `scan-${id}`,
          width: bmp.width,
          height: bmp.height,
          format: 'rgba8unorm',
          usage: { sampled: true, copyDst: true },
        });
        backend.writeTexture(tex, 0, 0, bmp.width, bmp.height, px, bmp.width * 4);
        bmp.close();
        this.scans.set(id, tex);
        return tex;
      } catch (err) {
        console.warn(`[linseed] canvas texture ${id} could not be loaded`, err);
        return null;
      } finally {
        this.scanLoads.delete(id);
      }
    })();
    this.scanLoads.set(id, load);
    return load;
  }

  /* ------------------------------------------------------------ documents */

  /** Start a fresh document (same size reuses the GPU state; a new size rebuilds it). */
  async newDocument(spec?: Partial<CanvasSpec>, title?: string): Promise<void> {
    if (this.activeStroke) this.endStroke();
    this.settleInk();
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
      this.settleInk();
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
    this.settleInk();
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
      this.canvasState.clear(doc.layers.length);
      // The substrate depends on the seed/preset: regenerate in place.
      this.canvasState.spec = doc.canvas;
    } else {
      this.pipeline.destroy();
      this.renderer.destroy();
      this.history.destroy();
      this.canvasState.destroy();
      this.canvasState = new CanvasState(this.backend, doc.canvas, doc.layers.length);
      this.pipeline = new Pipeline(this.backend, this.canvasState, this.pigment, this.params);
      this.renderer = new Renderer(this.backend, this.canvasState);
      this.history = new TileHistory(this.backend, this.canvasState, this.historyBudget);
    }
    this.assignSlots();
    this.refreshSubstrate();
    for (const t of tiles) {
      const r = this.canvasState.tileRect(t.tile);
      if (r.w !== t.w || r.h !== t.h) continue;
      const slot = this.slotOf.get(t.layer ?? BASE_LAYER_ID);
      if (slot === undefined) continue; // tiles of a layer that no longer exists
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
        slot,
      );
      this.backend.writeTexture(
        this.canvasState.height_,
        r.x,
        r.y,
        r.w,
        r.h,
        new Uint8Array(t.height),
        256,
        slot,
      );
      this.backend.writeTexture(
        this.canvasState.phys,
        r.x,
        r.y,
        r.w,
        r.h,
        new Uint8Array(t.phys),
        512,
        slot,
      );
      this.painted.get(slot)?.add(t.tile);
    }
    this.syncLook();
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

  /** Read tiles of one layer slot (default: the active layer) back from the GPU (three planes, raw bytes). */
  async readTiles(tiles: number[], slot = this.canvasState.activeSlot): Promise<TilePlanes[]> {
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
        rec.copyTextureToBuffer(
          this.canvasState.paint,
          r.x,
          r.y,
          r.w,
          r.h,
          staging,
          off,
          512,
          slot,
        );
        rec.copyTextureToBuffer(
          this.canvasState.height_,
          r.x,
          r.y,
          r.w,
          r.h,
          staging,
          off + 64 * 512,
          256,
          slot,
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
          slot,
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

  /**
   * A small picture of one layer's paint for the layers panel: sRGB bytes,
   * alpha = coverage, at most `maxSide` px on the long side. Only the tiles
   * the layer has been painted on are read back.
   */
  async layerThumbnail(
    id: string,
    maxSide = 96,
  ): Promise<{ width: number; height: number; data: Uint8ClampedArray } | null> {
    const slot = this.slotOf.get(id);
    if (slot === undefined) return null;
    const c = this.canvasState;
    const scale = Math.min(1, maxSide / Math.max(c.width, c.height));
    const width = Math.max(1, Math.round(c.width * scale));
    const height = Math.max(1, Math.round(c.height * scale));
    const data = new Uint8ClampedArray(width * height * 4);
    const tiles = [...(this.painted.get(slot) ?? [])];
    if (!tiles.length) return { width, height, data };

    const ROW = 64 * 8;
    const acc = new Float32Array(width * height * 4);
    const n = new Uint32Array(width * height);
    const half = f16Table();
    const step = Math.max(1, Math.floor(1 / scale / 2));
    for (let i = 0; i < tiles.length; i += 128) {
      const part = tiles.slice(i, i + 128);
      const staging = this.backend.createBuffer({
        label: 'thumb-readback',
        size: part.length * 64 * ROW,
        usage: { mapRead: true, copyDst: true },
      });
      const rec = this.backend.beginCommands('thumb-readback');
      part.forEach((tile, k) => {
        const r = c.tileRect(tile);
        rec.copyTextureToBuffer(c.paint, r.x, r.y, r.w, r.h, staging, k * 64 * ROW, ROW, slot);
      });
      await rec.submit();
      const buf = await this.backend.readBuffer(staging, part.length * 64 * ROW);
      staging.destroy();
      if (this.destroyed) return null;
      const u16 = new Uint16Array(buf);
      part.forEach((tile, k) => {
        const r = c.tileRect(tile);
        const base = k * 64 * 256;
        for (let y = 0; y < r.h; y += step) {
          const ty = Math.min(height - 1, Math.floor((r.y + y) * scale));
          for (let x = 0; x < r.w; x += step) {
            const o = base + y * 256 + x * 4;
            const a = half[u16[o + 3]!]!;
            const t = ty * width + Math.min(width - 1, Math.floor((r.x + x) * scale));
            acc[t * 4] = acc[t * 4]! + half[u16[o]!]! * a;
            acc[t * 4 + 1] = acc[t * 4 + 1]! + half[u16[o + 1]!]! * a;
            acc[t * 4 + 2] = acc[t * 4 + 2]! + half[u16[o + 2]!]! * a;
            acc[t * 4 + 3] = acc[t * 4 + 3]! + a;
            n[t]!++;
          }
        }
      });
    }
    const enc = (v: number) =>
      255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055);
    for (let t = 0; t < n.length; t++) {
      const a = acc[t * 4 + 3]!;
      if (!n[t] || a <= 0) continue;
      data[t * 4] = enc(acc[t * 4]! / a);
      data[t * 4 + 1] = enc(acc[t * 4 + 1]! / a);
      data[t * 4 + 2] = enc(acc[t * 4 + 2]! / a);
      data[t * 4 + 3] = (255 * a) / n[t]!;
    }
    return { width, height, data };
  }

  /** Tile autosaves are serialised so an older readback can never overwrite a newer one. */
  private persistChain: Promise<void> = Promise.resolve();

  private persistTiles(tiles: number[], slot = this.canvasState.activeSlot): Promise<void> {
    if (!this.persistence || !tiles.length) return Promise.resolve();
    const docId = this.doc.id;
    const layer = this.layerOfSlot(slot);
    if (!layer) return Promise.resolve();
    const rev = ++this.tileRev;
    this.persistChain = this.persistChain.then(async () => {
      try {
        const planes = await this.readTiles(tiles, slot);
        if (this.destroyed) return;
        await this.persistence!.saveTiles(docId, rev, planes, layer);
      } catch (err) {
        if (err instanceof StorageFullError) this.emit('storage-full');
        else console.warn('[linseed] tile autosave failed', err);
      }
    });
    return this.persistChain;
  }

  /* ------------------------------------------------------------ export */

  exportPixels(): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
    this.flushReshade();
    return this.renderer.renderToPixels(this.doc.light, this.exposure, {
      ground: groundLinear(this.doc.canvas.ground),
      scatterLen: this.params.scatterLen,
    });
  }

  /** Debug readback of a single pixel's physical state (Lab). */
  async probe(
    x: number,
    y: number,
  ): Promise<{
    height: number;
    wet: number;
    /** What binds the film: −1 loose dust, 0 oil, +1 wax (stroke/media.ts). */
    binder: number;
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
    const c = this.canvasState;
    const slot = c.activeSlot;
    rec.copyTextureToBuffer(c.paint, px, py, 1, 1, staging, 0, 256, slot);
    rec.copyTextureToBuffer(c.height_, px, py, 1, 1, staging, 256, 256, slot);
    rec.copyTextureToBuffer(c.phys, px, py, 1, 1, staging, 512, 256, slot);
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
      binder: f16(q16[1]!),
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
    for (const t of this.scans.values()) t.destroy();
    this.backend.destroy();
  }

  /** Expose the clamped canvas rect helper for the UI (fit-to-screen etc.). */
  static clampRect = clampRect;
}

let f16Cache: Float32Array | null = null;
/** Every half-float bit pattern decoded once (for fast thumbnail readbacks). */
function f16Table(): Float32Array {
  if (f16Cache) return f16Cache;
  const t = new Float32Array(65536);
  for (let u = 0; u < 65536; u++) {
    const s = u & 0x8000 ? -1 : 1;
    const e = (u & 0x7c00) >> 10;
    const f = u & 0x03ff;
    t[u] =
      e === 0
        ? s * Math.pow(2, -14) * (f / 1024)
        : e === 0x1f
          ? 0
          : s * Math.pow(2, e - 15) * (1 + f / 1024);
  }
  return (f16Cache = t);
}

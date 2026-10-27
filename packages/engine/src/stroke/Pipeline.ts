/**
 * The simulation pipeline: owns the compute pipelines and per-batch buffers,
 * builds the spatial cell grid on the CPU and records the ordered passes.
 *
 * Per batch (≤ 32 substeps):
 *   snapshot(rect) → P1 bristle_load → P2 deposit → snapshot → P3 displace →
 *   snapshot → P3b paste → snapshot → P4 mixwet → shade(rect + halo)
 * Drying (P5) runs on a timer over window-sized chunks of the whole canvas.
 *
 * Ink brushes replace deposit → mixwet with ink_deposit, which lays ink and water into the wash; the
 * wash (wash_step, then wash_lay once a frame) runs over the wet region until the paper is dry.
 */
import type {
  BindGroup,
  CommandRecorder,
  ComputePipeline,
  GpuBackend,
  GpuBuffer,
  GpuTexture,
} from '../gpu/Backend';
import { composeShader } from '../gpu/ShaderCatalog';
import type { PigmentModel } from '../pigment/PigmentModel';
import type { CanvasState } from '../canvas/CanvasState';
import { SUBSTRATE_INDEX, SUBSTRATE_PRESETS } from '../canvas/CanvasState';
import type { Rect } from '../canvas/Rect';
import { clampRect, expandRect, intersectRect, unionRect } from '../canvas/Rect';
import { brushCapacity, toolBinder, type BrushPreset } from '../brush/presets';
import { SPLAT_FLOATS, contactOverlap, splatBristle } from '../brush/BristleModel';
import type { SimParams } from './SimParams';
import { WASH } from './wash';

import {
  IMPASTO_GAIN,
  MAX_BRISTLES,
  MAX_SPLATS,
  MAX_SUBSTEPS_PER_BATCH,
  crumbOffset,
} from './constants';
export { MAX_BRISTLES, MAX_SPLATS, MAX_SUBSTEPS_PER_BATCH };
const CELL_SIZE = 16;
const MAX_CELLS = (1024 / CELL_SIZE) * (1024 / CELL_SIZE);
const MAX_CELL_ITEMS = MAX_SPLATS * 16;
/** halo around the contact bbox: displacement (3 px) + mixing (1 px) + kernel growth */
const SIM_HALO = 6;
/** shade needs the Sobel ring plus the AO reach (shade.wgsl: 1.5 × 1.55⁶ ≈ 21 px) */
const SHADE_HALO = 22;
/** Most wash steps a frame runs; a slow frame slows the wash rather than stalling the next one. */
const MAX_WASH_STEPS = 12;
/** Room the wash steps get round fresh ink before the wet bounds come back from the GPU, px. */
const WASH_ROOM = 24;
/** wash_lay.wgsl FAR: no wet pixel. */
const WASH_FAR = 1 << 30;

export interface BatchInput {
  /** [x, y, r, force, vx, vy, bristle, substep] × count */
  geom: Float32Array;
  count: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  /** travel distance per substep index, then the duration of each (MAX_SUBSTEPS_PER_BATCH apart) */
  stepDs: Float32Array;
  bristleCount: number;
  /** seconds covered by this batch */
  dt: number;
  /** substeps in this batch */
  substeps: number;
}

export interface BatchResult {
  rect: Rect;
  shadeRect: Rect;
  splats: number;
}

export class Pipeline {
  private pBristle!: ComputePipeline;
  private pDeposit!: ComputePipeline;
  private pDisplace!: ComputePipeline;
  private pPaste!: ComputePipeline;
  private pInkDeposit!: ComputePipeline;
  private pWashStep!: ComputePipeline;
  private pWashLay!: ComputePipeline;
  private pMixwet!: ComputePipeline;
  private pDry!: ComputePipeline;
  private pShade!: ComputePipeline;
  private pSubstrate!: ComputePipeline;
  private pMerge!: ComputePipeline;
  private readonly mergeUniform: GpuBuffer;

  private readonly uniform: GpuBuffer;
  private readonly uniformData = new ArrayBuffer(144);
  private readonly uI32 = new Int32Array(this.uniformData, 0, 8);
  private readonly uF32 = new Float32Array(this.uniformData, 32, 28);
  private readonly substrateUniform: GpuBuffer;
  /** Scanned ground height map (setScan) and the mid-grey 1×1 used without one. */
  private readonly scanFallback: GpuTexture;
  private scanTex: GpuTexture;
  /** Visual relief settings the shade pass bakes into normals and AO. */
  look = { heightScale: IMPASTO_GAIN, weave: 1 };

  private readonly geom: GpuBuffer;
  private readonly order: GpuBuffer;
  private readonly ranges: GpuBuffer;
  private readonly bstate: GpuBuffer;
  private readonly sout: GpuBuffer;
  private readonly stepDs: GpuBuffer;
  private readonly cellStart: GpuBuffer;
  private readonly cellCount: GpuBuffer;
  private readonly cellItems: GpuBuffer;

  // CPU scratch
  private readonly orderCpu = new Uint32Array(MAX_SPLATS);
  private readonly rangesCpu = new Uint32Array(MAX_BRISTLES * 2);
  private readonly perBristle = new Uint32Array(MAX_BRISTLES);
  private readonly cellCountCpu = new Uint32Array(MAX_CELLS);
  private readonly cellStartCpu = new Uint32Array(MAX_CELLS);
  private readonly cellCursor = new Uint32Array(MAX_CELLS);
  private readonly cellItemsCpu = new Uint32Array(MAX_CELL_ITEMS);

  private bgBristle!: BindGroup;
  private bgDeposit!: BindGroup;
  private bgDisplace!: BindGroup;
  private bgPaste!: BindGroup;
  private bgInkDeposit!: BindGroup;
  /**
   * Wash uniforms and bind groups: 'step' (water → spare, spare → water), and one per window-sized
   * chunk of the wet region for wash_lay.
   */
  private readonly washSets = new Map<string, { u: GpuBuffer; bg: BindGroup[] }>();
  /** Every pixel the water may reach (null: the paper is dry): the brush rects plus WASH.REACH. */
  private washReach: Rect | null = null;
  /** The part of it that may still be wet, where the steps run (walls no water crosses). */
  private washBox: Rect | null = null;
  /** How long the wash has run since ink last landed, steps owed. */
  private washClock = 0;
  private washOwed = 0;
  /** Wet bounds on their way back from the GPU: steps run since, ink laid down since. */
  private washProbe: { steps: number; fresh: Rect | null } | null = null;
  /** The GPU found nothing wet: the next tick finishes the wash. */
  private washDry = false;
  /** The bounds staging buffer is mapped or about to be: no copy into it until it is back. */
  private washReading = false;
  private readonly washBounds: GpuBuffer;
  private readonly washStaging: GpuBuffer;
  private bgMixwet!: BindGroup;
  /** one per layer slot: drying runs on every wet layer, not only the active one */
  private bgDry: BindGroup[] = [];
  private bgShade!: BindGroup;
  private boundGeneration = -1;

  private brush: BrushPreset | null = null;
  private brushSize = 0;
  /** Where this stroke's paste crumbs sit in the noise field (deposit.wgsl crumb). */
  private crumbOffset: [number, number] = [0, 0];
  private dryClock = 0;
  /** Document time (s) until which some paint may still be wet; drying is skipped after it. */
  /** document time (s) until which each layer slot may still hold wet paint */
  private wetUntil: number[] = [];

  constructor(
    private readonly backend: GpuBackend,
    private readonly canvas: CanvasState,
    private pigment: PigmentModel,
    public params: SimParams,
  ) {
    const b = backend;
    this.uniform = b.createBuffer({
      label: 'frame-uniforms',
      size: 144,
      usage: { uniform: true, copyDst: true },
    });
    this.washBounds = b.createBuffer({
      label: 'wash-bounds',
      size: 16,
      usage: { storage: true, copySrc: true, copyDst: true },
    });
    this.washStaging = b.createBuffer({
      label: 'wash-bounds-read',
      size: 16,
      usage: { mapRead: true, copyDst: true },
    });
    this.mergeUniform = b.createBuffer({
      label: 'merge-uniforms',
      size: 32,
      usage: { uniform: true, copyDst: true },
    });
    this.substrateUniform = b.createBuffer({
      label: 'substrate-uniforms',
      size: 48,
      usage: { uniform: true, copyDst: true },
    });
    this.scanFallback = b.createTexture({
      label: 'scan-fallback',
      width: 1,
      height: 1,
      format: 'rgba8unorm',
      usage: { sampled: true, copyDst: true },
    });
    b.writeTexture(this.scanFallback, 0, 0, 1, 1, new Uint8Array([128, 128, 128, 255]), 4);
    this.scanTex = this.scanFallback;
    this.geom = b.createBuffer({
      label: 'splat-geom',
      size: MAX_SPLATS * SPLAT_FLOATS * 4,
      usage: { storage: true, copyDst: true },
    });
    this.order = b.createBuffer({
      label: 'splat-order',
      size: MAX_SPLATS * 4,
      usage: { storage: true, copyDst: true },
    });
    this.ranges = b.createBuffer({
      label: 'bristle-ranges',
      size: MAX_BRISTLES * 8,
      usage: { storage: true, copyDst: true },
    });
    this.bstate = b.createBuffer({
      label: 'bristle-state',
      size: MAX_BRISTLES * 48,
      usage: { storage: true, copyDst: true },
    });
    this.sout = b.createBuffer({
      label: 'splat-out',
      size: MAX_SPLATS * 32,
      usage: { storage: true, copyDst: true },
    });
    this.stepDs = b.createBuffer({
      label: 'step-ds',
      size: MAX_SUBSTEPS_PER_BATCH * 8,
      usage: { storage: true, copyDst: true },
    });
    this.cellStart = b.createBuffer({
      label: 'cell-start',
      size: MAX_CELLS * 4,
      usage: { storage: true, copyDst: true },
    });
    this.cellCount = b.createBuffer({
      label: 'cell-count',
      size: MAX_CELLS * 4,
      usage: { storage: true, copyDst: true },
    });
    this.cellItems = b.createBuffer({
      label: 'cell-items',
      size: MAX_CELL_ITEMS * 4,
      usage: { storage: true, copyDst: true },
    });
    this.compile();
  }

  get pigmentModel(): PigmentModel {
    return this.pigment;
  }

  setPigmentModel(model: PigmentModel): void {
    if (model.id === this.pigment.id) return;
    this.pigment = model;
    this.compile();
    this.boundGeneration = -1;
  }

  private compile(): void {
    const b = this.backend;
    const pw = this.pigment.wgsl;
    this.pBristle = b.createComputePipeline({
      label: 'bristle_load',
      code: composeShader('bristle_load', pw),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'rgba16float' },
        { binding: 2, kind: 'texture', format: 'r32float' },
        { binding: 3, kind: 'texture', format: 'rgba16float' },
        { binding: 4, kind: 'storage-read' },
        { binding: 5, kind: 'storage-read' },
        { binding: 6, kind: 'storage-read' },
        { binding: 7, kind: 'storage-rw' },
        { binding: 8, kind: 'storage-rw' },
        { binding: 9, kind: 'storage-read' },
        { binding: 10, kind: 'texture', format: 'r32float' },
      ],
    });
    this.pDeposit = b.createComputePipeline({
      label: 'deposit',
      code: composeShader('deposit', pw),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'rgba16float' },
        { binding: 2, kind: 'texture', format: 'r32float' },
        { binding: 3, kind: 'texture', format: 'rgba16float' },
        { binding: 4, kind: 'texture', format: 'rgba8unorm' },
        { binding: 5, kind: 'storage-texture-write', format: 'rgba16float' },
        { binding: 6, kind: 'storage-texture-write', format: 'r32float' },
        { binding: 7, kind: 'storage-texture-write', format: 'rgba16float' },
        { binding: 8, kind: 'storage-read' },
        { binding: 9, kind: 'storage-read' },
        { binding: 10, kind: 'storage-read' },
        { binding: 11, kind: 'storage-read' },
        { binding: 12, kind: 'storage-read' },
        { binding: 13, kind: 'texture', format: 'r32float' },
      ],
    });
    this.pDisplace = b.createComputePipeline({
      label: 'displace',
      code: composeShader('displace', pw),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'rgba16float' },
        { binding: 2, kind: 'texture', format: 'r32float' },
        { binding: 3, kind: 'texture', format: 'rgba16float' },
        { binding: 4, kind: 'storage-texture-write', format: 'rgba16float' },
        { binding: 5, kind: 'storage-texture-write', format: 'r32float' },
        { binding: 6, kind: 'storage-texture-write', format: 'rgba16float' },
        { binding: 7, kind: 'storage-read' },
        { binding: 8, kind: 'storage-read' },
        { binding: 9, kind: 'storage-read' },
        { binding: 10, kind: 'storage-read' },
      ],
    });
    this.pPaste = b.createComputePipeline({
      label: 'paste',
      code: composeShader('paste'),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'r32float' },
        { binding: 2, kind: 'texture', format: 'rgba16float' },
        { binding: 3, kind: 'storage-texture-write', format: 'r32float' },
        { binding: 4, kind: 'storage-read' },
        { binding: 5, kind: 'storage-read' },
        { binding: 6, kind: 'storage-read' },
        { binding: 7, kind: 'storage-read' },
        { binding: 8, kind: 'storage-texture-write', format: 'rgba16float' },
      ],
    });
    this.pMixwet = b.createComputePipeline({
      label: 'mixwet',
      code: composeShader('mixwet', pw),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'rgba16float' },
        { binding: 2, kind: 'texture', format: 'r32float' },
        { binding: 3, kind: 'texture', format: 'rgba16float' },
        { binding: 4, kind: 'storage-texture-write', format: 'rgba16float' },
        { binding: 5, kind: 'storage-texture-write', format: 'r32float' },
        { binding: 6, kind: 'storage-texture-write', format: 'rgba16float' },
      ],
    });
    this.pDry = b.createComputePipeline({
      label: 'dry',
      code: composeShader('dry'),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'r32float' },
        { binding: 2, kind: 'texture', format: 'rgba16float' },
        { binding: 3, kind: 'storage-texture-write', format: 'rgba16float' },
      ],
    });
    this.pShade = b.createComputePipeline({
      label: 'shade',
      code: composeShader('shade'),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'r32float', array: true },
        { binding: 2, kind: 'uniform' },
        { binding: 3, kind: 'texture', format: 'rgba8unorm' },
        { binding: 4, kind: 'storage-texture-write', format: 'rgba16float' },
      ],
    });
    this.pMerge = b.createComputePipeline({
      label: 'merge',
      code: composeShader('merge'),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'rgba16float' },
        { binding: 2, kind: 'texture', format: 'r32float' },
        { binding: 3, kind: 'texture', format: 'rgba16float' },
        { binding: 4, kind: 'texture', format: 'rgba16float' },
        { binding: 5, kind: 'texture', format: 'r32float' },
        { binding: 6, kind: 'texture', format: 'rgba16float' },
        { binding: 7, kind: 'storage-texture-write', format: 'rgba16float' },
        { binding: 8, kind: 'storage-texture-write', format: 'r32float' },
        { binding: 9, kind: 'storage-texture-write', format: 'rgba16float' },
      ],
    });
    this.pInkDeposit = b.createComputePipeline({
      label: 'ink_deposit',
      code: composeShader('ink_deposit', pw),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'rgba32uint' },
        { binding: 2, kind: 'texture', format: 'rgba8unorm' },
        { binding: 3, kind: 'storage-texture-write', format: 'rgba32uint' },
        { binding: 4, kind: 'storage-read' },
        { binding: 5, kind: 'storage-read' },
        { binding: 6, kind: 'storage-read' },
        { binding: 7, kind: 'storage-read' },
        { binding: 8, kind: 'storage-read' },
        { binding: 9, kind: 'texture', format: 'r32float' },
        { binding: 10, kind: 'texture', format: 'rgba16float' },
      ],
    });
    this.pWashStep = b.createComputePipeline({
      label: 'wash_step',
      code: composeShader('wash_step'),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'rgba32uint' },
        { binding: 2, kind: 'texture', format: 'rgba8unorm' },
        { binding: 3, kind: 'storage-texture-write', format: 'rgba32uint' },
        { binding: 4, kind: 'texture', format: 'r32float' },
        { binding: 5, kind: 'texture', format: 'rgba16float' },
      ],
    });
    this.pWashLay = b.createComputePipeline({
      label: 'wash_lay',
      code: composeShader('wash_lay', pw),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'texture', format: 'rgba32uint' },
        { binding: 2, kind: 'texture', format: 'rgba16float' },
        { binding: 3, kind: 'texture', format: 'r32float' },
        { binding: 4, kind: 'texture', format: 'rgba16float' },
        { binding: 5, kind: 'storage-texture-write', format: 'rgba32uint' },
        { binding: 6, kind: 'storage-texture-write', format: 'rgba16float' },
        { binding: 7, kind: 'storage-texture-write', format: 'r32float' },
        { binding: 8, kind: 'storage-texture-write', format: 'rgba16float' },
        { binding: 9, kind: 'storage-rw' },
      ],
    });
    this.pSubstrate = b.createComputePipeline({
      label: 'substrate',
      code: composeShader('substrate'),
      entry: 'main',
      bindings: [
        { binding: 0, kind: 'uniform' },
        { binding: 1, kind: 'storage-texture-write', format: 'rgba8unorm' },
        { binding: 2, kind: 'texture', format: 'rgba8unorm' },
      ],
    });
  }

  private ensureBindGroups(): void {
    if (this.boundGeneration === this.canvas.generation) return;
    const b = this.backend;
    const c = this.canvas;
    const a = c.activeSlot;
    this.bgBristle = b.createBindGroup('bg-bristle', this.pBristle, [
      { binding: 0, buffer: this.uniform },
      { binding: 1, texture: c.paint, layer: a },
      { binding: 2, texture: c.height_, layer: a },
      { binding: 3, texture: c.phys, layer: a },
      { binding: 4, buffer: this.geom },
      { binding: 5, buffer: this.order },
      { binding: 6, buffer: this.ranges },
      { binding: 7, buffer: this.bstate },
      { binding: 8, buffer: this.sout },
      { binding: 9, buffer: this.stepDs },
      { binding: 10, texture: c.strokeBase },
    ]);
    this.bgDeposit = b.createBindGroup('bg-deposit', this.pDeposit, [
      { binding: 0, buffer: this.uniform },
      { binding: 1, texture: c.winPaint },
      { binding: 2, texture: c.winHeight },
      { binding: 3, texture: c.winPhys },
      { binding: 4, texture: c.substrate },
      { binding: 5, texture: c.paint, layer: a },
      { binding: 6, texture: c.height_, layer: a },
      { binding: 7, texture: c.phys, layer: a },
      { binding: 8, buffer: this.geom },
      { binding: 9, buffer: this.sout },
      { binding: 10, buffer: this.cellStart },
      { binding: 11, buffer: this.cellCount },
      { binding: 12, buffer: this.cellItems },
      { binding: 13, texture: c.strokeBase },
    ]);
    this.bgDisplace = b.createBindGroup('bg-displace', this.pDisplace, [
      { binding: 0, buffer: this.uniform },
      { binding: 1, texture: c.winPaint },
      { binding: 2, texture: c.winHeight },
      { binding: 3, texture: c.winPhys },
      { binding: 4, texture: c.paint, layer: a },
      { binding: 5, texture: c.height_, layer: a },
      { binding: 6, texture: c.phys, layer: a },
      { binding: 7, buffer: this.geom },
      { binding: 8, buffer: this.cellStart },
      { binding: 9, buffer: this.cellCount },
      { binding: 10, buffer: this.cellItems },
    ]);
    this.bgPaste = b.createBindGroup('bg-paste', this.pPaste, [
      { binding: 0, buffer: this.uniform },
      { binding: 1, texture: c.winHeight },
      { binding: 2, texture: c.winPhys },
      { binding: 3, texture: c.height_, layer: a },
      { binding: 4, buffer: this.geom },
      { binding: 5, buffer: this.cellStart },
      { binding: 6, buffer: this.cellCount },
      { binding: 7, buffer: this.cellItems },
      { binding: 8, texture: c.phys, layer: a },
    ]);
    this.bgMixwet = b.createBindGroup('bg-mixwet', this.pMixwet, [
      { binding: 0, buffer: this.uniform },
      { binding: 1, texture: c.winPaint },
      { binding: 2, texture: c.winHeight },
      { binding: 3, texture: c.winPhys },
      { binding: 4, texture: c.paint, layer: a },
      { binding: 5, texture: c.height_, layer: a },
      { binding: 6, texture: c.phys, layer: a },
    ]);
    this.bgDry = Array.from({ length: c.capacity }, (_, slot) =>
      b.createBindGroup(`bg-dry-${slot}`, this.pDry, [
        { binding: 0, buffer: this.uniform },
        { binding: 1, texture: c.winHeight },
        { binding: 2, texture: c.winPhys },
        { binding: 3, texture: c.phys, layer: slot },
      ]),
    );
    this.bgShade = b.createBindGroup('bg-shade', this.pShade, [
      { binding: 0, buffer: this.uniform },
      { binding: 1, texture: c.height_, array: true },
      { binding: 2, buffer: c.stackUniform },
      { binding: 3, texture: c.substrate },
      { binding: 4, texture: c.shade },
    ]);
    const w = c.water;
    this.bgInkDeposit = b.createBindGroup('bg-ink-deposit', this.pInkDeposit, [
      { binding: 0, buffer: this.uniform },
      { binding: 1, texture: w.win },
      { binding: 2, texture: c.substrate },
      { binding: 3, texture: w.water },
      { binding: 4, buffer: this.geom },
      { binding: 5, buffer: this.sout },
      { binding: 6, buffer: this.cellStart },
      { binding: 7, buffer: this.cellCount },
      { binding: 8, buffer: this.cellItems },
      // The film the hairs meet: wax and oil shed the water (common.wgsl water_resist).
      { binding: 9, texture: c.height_, layer: a },
      { binding: 10, texture: c.phys, layer: a },
    ]);
    for (const set of this.washSets.values()) set.u.destroy();
    this.washSets.clear();
    this.boundGeneration = this.canvas.generation;
  }

  /** Write the frame uniform block. Must be followed by a submit before the next write. */
  private writeUniforms(
    rect: Rect,
    cellsPerRow: number,
    dt: number,
    docTime: number,
    overlap = 1,
    substeps = 1,
  ): void {
    const c = this.canvas;
    const p = this.params;
    const brush = this.brush;
    const preset = SUBSTRATE_PRESETS[c.spec.substratePreset];
    this.uI32.set([rect.x, rect.y, rect.w, rect.h, c.width, c.height, CELL_SIZE, cellsPerRow]);
    this.uF32.set([
      c.spec.pxPitchUm,
      dt,
      docTime,
      overlap,
      brush?.depositRate ?? 0,
      brush?.pickupRate ?? 0,
      brush ? brushCapacity(brush, this.brushSize) : 0,
      brush?.groove ?? 0,
      p.kCov,
      p.grooveCap,
      p.displaceGain,
      p.mixGain,
      p.wetTau,
      p.leveling,
      preset.reliefUm,
      p.scatterLen,
      this.look.heightScale,
      this.look.weave,
      substeps,
      brush?.finish ?? 0.4,
      this.crumbOffset[0],
      this.crumbOffset[1],
      brush?.crumble ?? 0,
      brush?.tooth ?? 0,
      brush?.hidingGain ?? 1,
      brush?.press ?? 0,
      brush ? toolBinder(brush) : 0,
      brush?.hardness ?? 0,
    ]);
    this.backend.writeBuffer(this.uniform, 0, new Uint8Array(this.uniformData));
  }

  /**
   * The scanned height map the substrate samples for a scanned ground
   * (rgba8unorm, relief in r). Pass null to fall back to a flat 1×1 map.
   * The caller owns the texture.
   */
  setScan(tex: GpuTexture | null): void {
    this.scanTex = tex ?? this.scanFallback;
  }

  /** Generate the substrate texture for the current document. */
  generateSubstrate(): void {
    const c = this.canvas;
    const preset = SUBSTRATE_PRESETS[c.spec.substratePreset];
    const data = new ArrayBuffer(48);
    new Int32Array(data, 0, 4).set([c.width, c.height, SUBSTRATE_INDEX[c.spec.substratePreset], 0]);
    new Float32Array(data, 16, 8).set([
      (c.spec.substrateSeed % 1000) / 7.0,
      preset.periodPx,
      preset.gesso,
      preset.absorb,
      c.spec.imperfections ?? 0,
      // Scans are measured at 150 µm per canvas pixel.
      ((preset.scanScale ?? 1) * c.spec.pxPitchUm) / 150,
      0,
      0,
    ]);
    this.backend.writeBuffer(this.substrateUniform, 0, new Uint8Array(data));
    const bg = this.backend.createBindGroup('bg-substrate', this.pSubstrate, [
      { binding: 0, buffer: this.substrateUniform },
      { binding: 1, texture: c.substrate },
      { binding: 2, texture: this.scanTex },
    ]);
    const rec = this.backend.beginCommands('substrate');
    rec.compute(
      this.pSubstrate,
      bg,
      Math.ceil(c.width / 8),
      Math.ceil(c.height / 8),
      1,
      'substrate',
    );
    void rec.submit();
  }

  /** Recompute normals + AO for `rect` (already expanded by the caller if needed). Own submit. */
  shade(rect: Rect, wantTiming = false): Promise<Map<string, number> | null> {
    this.ensureBindGroups();
    const r = clampRect(rect, this.canvas.width, this.canvas.height);
    if (r.w <= 0 || r.h <= 0) return Promise.resolve(null);
    this.writeUniforms(r, 1, 0, 0);
    const rec = this.backend.beginCommands('shade', wantTiming);
    rec.compute(this.pShade, this.bgShade, Math.ceil(r.w / 8), Math.ceil(r.h / 8), 1, 'shade');
    return rec.submit();
  }

  /** Shade the whole canvas (after load / undo of large regions). */
  shadeAll(): void {
    void this.shade({ x: 0, y: 0, w: this.canvas.width, h: this.canvas.height });
  }

  /** Upload the per-bristle pigment/load state at the start of a stroke. */
  beginStroke(brush: BrushPreset, size: number, bristleState: Float32Array, seed = 1): void {
    this.brush = brush;
    this.brushSize = size;
    this.crumbOffset = crumbOffset(seed);
    this.backend.writeBuffer(this.bstate, 0, bristleState);
    // The film the stroke finds: hairs ride on it and scrape it (bristle_load.wgsl).
    const rec = this.backend.beginCommands('stroke-base');
    this.canvas.captureStrokeBase(rec);
    void rec.submit();
  }

  endStroke(): void {
    this.brush = null;
  }

  /**
   * Run one batch of contacts. Records and submits its own command list and
   * returns the modified rect. `beforeSim` lets the caller snapshot undo tiles
   * into the same command list before anything is modified.
   */
  runBatch(
    input: BatchInput,
    docTime: number,
    wantTiming: boolean,
    beforeSim?: (rec: CommandRecorder, rect: Rect) => void,
  ): { result: BatchResult; timings: Promise<Map<string, number> | null> } | null {
    if (!this.brush || input.count === 0) return null;
    this.ensureBindGroups();
    const c = this.canvas;
    const bb = input.bbox;
    const rect = c.clampToWindow(
      expandRect({ x: bb.x0, y: bb.y0, w: bb.x1 - bb.x0, h: bb.y1 - bb.y0 }, SIM_HALO),
    );
    if (rect.w <= 0 || rect.h <= 0) return null;
    const cols = Math.ceil(rect.w / CELL_SIZE);
    const rows = Math.ceil(rect.h / CELL_SIZE);
    const nCells = cols * rows;
    const count = Math.min(input.count, MAX_SPLATS);
    const g = input.geom;

    // ---- bristle-major order (preserves substep order within a bristle)
    const nb = Math.min(input.bristleCount, MAX_BRISTLES);
    this.perBristle.fill(0, 0, nb);
    for (let i = 0; i < count; i++) this.perBristle[splatBristle(g[i * SPLAT_FLOATS + 6]!)]!++;
    let acc = 0;
    for (let b = 0; b < nb; b++) {
      this.rangesCpu[b * 2] = acc;
      this.rangesCpu[b * 2 + 1] = this.perBristle[b]!;
      acc += this.perBristle[b]!;
      this.perBristle[b] = this.rangesCpu[b * 2]!;
    }
    for (let i = 0; i < count; i++) {
      const b = splatBristle(g[i * SPLAT_FLOATS + 6]!);
      this.orderCpu[this.perBristle[b]!++] = i;
    }

    // ---- cell grid (circle radius × 1.6 so the displacement pass can reuse it)
    this.cellCountCpu.fill(0, 0, nCells);
    const cc = this.cellCountCpu;
    for (let i = 0; i < count; i++) {
      const o = i * SPLAT_FLOATS;
      const x = g[o]! - rect.x;
      const y = g[o + 1]! - rect.y;
      const r = g[o + 2]! * 1.6 + 0.5;
      const cx0 = Math.max(0, Math.floor((x - r) / CELL_SIZE));
      const cy0 = Math.max(0, Math.floor((y - r) / CELL_SIZE));
      const cx1 = Math.min(cols - 1, Math.floor((x + r) / CELL_SIZE));
      const cy1 = Math.min(rows - 1, Math.floor((y + r) / CELL_SIZE));
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) cc[cy * cols + cx]!++;
    }
    let total = 0;
    for (let cIdx = 0; cIdx < nCells; cIdx++) {
      this.cellStartCpu[cIdx] = total;
      this.cellCursor[cIdx] = total;
      total += cc[cIdx]!;
    }
    if (total > MAX_CELL_ITEMS) return null;
    const cur = this.cellCursor;
    const items = this.cellItemsCpu;
    for (let i = 0; i < count; i++) {
      const o = i * SPLAT_FLOATS;
      const x = g[o]! - rect.x;
      const y = g[o + 1]! - rect.y;
      const r = g[o + 2]! * 1.6 + 0.5;
      const cx0 = Math.max(0, Math.floor((x - r) / CELL_SIZE));
      const cy0 = Math.max(0, Math.floor((y - r) / CELL_SIZE));
      const cx1 = Math.min(cols - 1, Math.floor((x + r) / CELL_SIZE));
      const cy1 = Math.min(rows - 1, Math.floor((y + r) / CELL_SIZE));
      for (let cy = cy0; cy <= cy1; cy++)
        for (let cx = cx0; cx <= cx1; cx++) items[cur[cy * cols + cx]!++] = i;
    }

    // ---- uploads (ordered before this batch's submit)
    const be = this.backend;
    be.writeBuffer(this.geom, 0, g.subarray(0, count * SPLAT_FLOATS));
    be.writeBuffer(this.order, 0, this.orderCpu.subarray(0, count));
    // Zero the ranges of unused bristle slots so stale counts from a previous brush never run.
    this.rangesCpu.fill(0, nb * 2);
    be.writeBuffer(this.ranges, 0, this.rangesCpu);
    be.writeBuffer(this.stepDs, 0, input.stepDs);
    be.writeBuffer(this.cellStart, 0, this.cellStartCpu.subarray(0, nCells));
    be.writeBuffer(this.cellCount, 0, this.cellCountCpu.subarray(0, nCells));
    be.writeBuffer(this.cellItems, 0, this.cellItemsCpu.subarray(0, Math.max(total, 1)));
    this.writeUniforms(rect, cols, input.dt, docTime, contactOverlap(g, count), input.substeps);

    // ---- passes
    const rec = be.beginCommands('sim-batch', wantTiming);
    beforeSim?.(rec, rect);
    const wx = Math.ceil(rect.w / 8);
    const wy = Math.ceil(rect.h / 8);
    if (this.brush.medium === 'ink') {
      // Ink and water go into the wash; the film only changes as the wash fixes the ink.
      c.water.snapshot(rec, rect);
      rec.compute(this.pBristle, this.bgBristle, Math.ceil(nb / 64), 1, 1, 'bristle_load');
      rec.compute(this.pInkDeposit, this.bgInkDeposit, wx, wy, 1, 'ink_deposit');
      const inkTimings = rec.submit();
      this.washReach = unionRect(
        this.washReach,
        clampRect(expandRect(rect, WASH.REACH), c.width, c.height),
      );
      const room = intersectRect(expandRect(rect, WASH_ROOM), this.washReach)!;
      this.washBox = unionRect(this.washBox, room);
      if (this.washProbe) this.washProbe.fresh = unionRect(this.washProbe.fresh, room);
      this.washDry = false;
      this.washClock = 0;
      return { result: { rect, shadeRect: rect, splats: count }, timings: inkTimings };
    }
    c.snapshot(rec, rect);
    rec.compute(this.pBristle, this.bgBristle, Math.ceil(nb / 64), 1, 1, 'bristle_load');
    rec.compute(this.pDeposit, this.bgDeposit, wx, wy, 1, 'deposit');
    if (this.params.passes.displace) {
      c.snapshot(rec, rect);
      rec.compute(this.pDisplace, this.bgDisplace, wx, wy, 1, 'displace');
    }
    if (this.params.passes.paste) {
      c.snapshot(rec, rect, { height: true, phys: true });
      rec.compute(this.pPaste, this.bgPaste, wx, wy, 1, 'paste');
    }
    if (this.params.passes.mixwet) {
      c.snapshot(rec, rect);
      rec.compute(this.pMixwet, this.bgMixwet, wx, wy, 1, 'mixwet');
    }
    const timings = rec.submit();
    this.wetUntil[c.activeSlot] = docTime + this.params.wetTau * 40;
    // Shade in a second submit: its uniform rect differs.
    const shadeRect = clampRect(expandRect(rect, SHADE_HALO), c.width, c.height);
    const shadeTimings = this.shade(shadeRect, wantTiming);
    const merged = Promise.all([timings, shadeTimings]).then(([a, b]) => {
      if (!a && !b) return null;
      const out = new Map<string, number>(a ?? []);
      for (const [k, v] of b ?? []) out.set(k, (out.get(k) ?? 0) + v);
      return out;
    });
    return { result: { rect, shadeRect, splats: count }, timings: merged };
  }

  /** True while ink and water are still moving in the paper. */
  get washActive(): boolean {
    return this.washBox !== null;
  }

  /**
   * Run the ink wash for `dt` seconds of document time (whole steps, at most MAX_WASH_STEPS a frame).
   * `beforeSim` lets the caller snapshot undo tiles before the film changes. Returns the region it
   * worked on, or null when nothing ran. When the paper is dry, or the wash time is up, the remaining
   * ink is fixed.
   */
  tickWash(dt: number, beforeSim?: (rec: CommandRecorder, rect: Rect) => void): Rect | null {
    const box = this.washBox;
    if (!box) return null;
    if (this.washDry) return this.finishWash(beforeSim);
    this.washOwed = Math.min(this.washOwed + dt * WASH.HZ, MAX_WASH_STEPS);
    // An odd number of steps leaves the state in the spare texture, and wash_lay brings it back.
    let steps = Math.floor(this.washOwed);
    if (steps % 2 === 0) steps -= 1;
    if (steps <= 0) return null;
    this.washOwed -= steps;
    this.washClock += steps / WASH.HZ;
    if (this.washClock >= WASH.SECONDS) return this.finishWash(beforeSim);
    this.runWash(box, steps, false, beforeSim);
    return box;
  }

  /** Run the wash's final step now: every drop of water gone, every bit of ink fixed. */
  finishWash(beforeSim?: (rec: CommandRecorder, rect: Rect) => void): Rect | null {
    const box = this.washBox;
    if (!box) return null;
    this.runWash(box, 1, true, beforeSim);
    this.washBox = null;
    this.washReach = null;
    this.washProbe = null;
    this.washDry = false;
    this.washClock = 0;
    this.washOwed = 0;
    // The fixed ink is a film now (a thin one): bring the relief and occlusion up to date.
    void this.shade(clampRect(expandRect(box, SHADE_HALO), this.canvas.width, this.canvas.height));
    return box;
  }

  private runWash(
    box: Rect,
    steps: number,
    final: boolean,
    beforeSim?: (rec: CommandRecorder, rect: Rect) => void,
  ): void {
    this.ensureBindGroups();
    const c = this.canvas;
    const be = this.backend;
    const walls = [box.x, box.y, box.x + box.w - 1, box.y + box.h - 1];
    const uniforms = (win: Rect, inner: Rect, last: boolean) => {
      const data = new ArrayBuffer(64);
      const i32 = new Int32Array(data, 0, 12);
      i32.set([win.x, win.y, win.w, win.h]);
      i32.set(walls, 4);
      i32.set([inner.x, inner.y, inner.x + inner.w - 1, inner.y + inner.h - 1], 8);
      new Float32Array(data, 48, 4).set([1 / WASH.HZ, last ? 1 : 0, this.params.scatterLen, 0]);
      return new Uint8Array(data);
    };
    const step = this.washSet('step');
    be.writeBuffer(step.u, 0, uniforms(box, box, false));
    // wash_lay reads the film through window-sized snapshots.
    const span = c.windowSize;
    const chunks: { lay: BindGroup; win: Rect }[] = [];
    for (let y = box.y; y < box.y + box.h; y += span) {
      for (let x = box.x; x < box.x + box.w; x += span) {
        const win = clampRect({ x, y, w: span, h: span }, box.x + box.w, box.y + box.h);
        const set = this.washSet(String(chunks.length));
        be.writeBuffer(set.u, 0, uniforms(win, win, final));
        chunks.push({ lay: set.bg[0]!, win });
      }
    }
    // Ask where the paper is still wet, one question in flight at a time.
    const probe = !this.washReading && !final;
    if (probe) be.writeBuffer(this.washBounds, 0, new Int32Array(4).fill(WASH_FAR));
    const rec = be.beginCommands('wash');
    beforeSim?.(rec, box);
    const wx = Math.ceil(box.w / 16),
      wy = Math.ceil(box.h / 16);
    for (let s = 0; s < steps; s++)
      rec.compute(this.pWashStep, step.bg[s % 2]!, wx, wy, 1, 'wash_step');
    for (const k of chunks) {
      c.snapshot(rec, k.win);
      rec.compute(
        this.pWashLay,
        k.lay,
        Math.ceil(k.win.w / 8),
        Math.ceil(k.win.h / 8),
        1,
        'wash_lay',
      );
    }
    if (probe) rec.copyBufferToBuffer(this.washBounds, 0, this.washStaging, 0, 16);
    void rec.submit();
    if (this.washProbe) this.washProbe.steps += steps;
    if (probe) {
      const p = { steps: 0, fresh: null as Rect | null };
      this.washProbe = p;
      this.washReading = true;
      be.readBuffer(this.washStaging, 16).then(
        (buf) => {
          this.washReading = false;
          this.probed(p, new Int32Array(buf));
        },
        () => {
          this.washReading = false;
          if (this.washProbe === p) this.washProbe = null;
        },
      );
    }
  }

  /**
   * The wet bounds are back: shrink the steps to them, with room for how far the water can have run
   * since (a pixel a step at most), plus any ink laid down since; nothing wet ends the wash.
   */
  private probed(p: { steps: number; fresh: Rect | null }, b: Int32Array): void {
    if (this.washProbe !== p) return;
    this.washProbe = null;
    const reach = this.washReach;
    if (!reach) return;
    let next: Rect | null = null;
    if (b[0]! < WASH_FAR) {
      const m = p.steps + 2;
      const wet = {
        x: b[0]! - m,
        y: b[1]! - m,
        w: -b[2]! - b[0]! + 1 + 2 * m,
        h: -b[3]! - b[1]! + 1 + 2 * m,
      };
      next = intersectRect(wet, reach);
    }
    if (p.fresh) next = unionRect(next, p.fresh);
    if (next) this.washBox = next;
    else this.washDry = true;
  }

  private washSet(key: string): { u: GpuBuffer; bg: BindGroup[] } {
    let set = this.washSets.get(key);
    if (set) return set;
    const b = this.backend;
    const c = this.canvas;
    const w = c.water;
    const a = c.activeSlot;
    const u = b.createBuffer({
      label: `wash-${key}`,
      size: 64,
      usage: { uniform: true, copyDst: true },
    });
    const stepBg = (from: GpuTexture, to: GpuTexture, name: string) =>
      b.createBindGroup(`bg-wash-step-${name}`, this.pWashStep, [
        { binding: 0, buffer: u },
        { binding: 1, texture: from },
        { binding: 2, texture: c.substrate },
        { binding: 3, texture: to },
        // The film the water meets: wax and oil shed it (wash_step film_resist).
        { binding: 4, texture: c.height_, layer: a },
        { binding: 5, texture: c.phys, layer: a },
      ]);
    set = {
      u,
      bg:
        key === 'step'
          ? [stepBg(w.water, w.spare, 'there'), stepBg(w.spare, w.water, 'back')]
          : [
              b.createBindGroup(`bg-wash-lay-${key}`, this.pWashLay, [
                { binding: 0, buffer: u },
                { binding: 1, texture: w.spare },
                { binding: 2, texture: c.winPaint },
                { binding: 3, texture: c.winHeight },
                { binding: 4, texture: c.winPhys },
                { binding: 5, texture: w.water },
                { binding: 6, texture: c.paint, layer: a },
                { binding: 7, texture: c.height_, layer: a },
                { binding: 8, texture: c.phys, layer: a },
                { binding: 9, buffer: this.washBounds },
              ]),
            ],
    };
    this.washSets.set(key, set);
    return set;
  }

  /** Advance drying by `dt` seconds of document time; runs at most every 0.4 s. Returns true when it ran. */
  tickDrying(dt: number, docTime: number): boolean {
    if (!this.params.passes.drying) return false;
    // Compare against the start of the interval: one long jump of document
    // time ("let it dry") must still dry the paint it jumps over.
    const wet = this.wetUntil.flatMap((until, slot) => (docTime - dt > until ? [] : [slot]));
    if (wet.length === 0) {
      this.dryClock = 0;
      return false;
    }
    this.dryClock += dt;
    if (this.dryClock < 0.4) return false;
    const elapsed = this.dryClock;
    this.dryClock = 0;
    this.ensureBindGroups();
    const c = this.canvas;
    const win = c.windowSize;
    for (const slot of wet) {
      if (slot >= c.capacity) continue;
      for (let y = 0; y < c.height; y += win) {
        for (let x = 0; x < c.width; x += win) {
          const rect = clampRect({ x, y, w: win, h: win }, c.width, c.height);
          this.writeUniforms(rect, 1, elapsed, 0);
          const rec = this.backend.beginCommands('dry');
          c.snapshot(rec, rect, { height: true, phys: true }, slot);
          const wx = Math.ceil(rect.w / 8);
          rec.compute(this.pDry, this.bgDry[slot]!, wx, Math.ceil(rect.h / 8), 1, 'dry');
          void rec.submit();
        }
      }
    }
    return true;
  }

  /**
   * Merge layer slot `top` down into slot `bottom` (merge.wgsl), window by
   * window. `weight` is the upper layer's visibility × opacity.
   */
  mergeLayers(top: number, bottom: number, weight: number): void {
    const c = this.canvas;
    const bg = this.backend.createBindGroup('bg-merge', this.pMerge, [
      { binding: 0, buffer: this.mergeUniform },
      { binding: 1, texture: c.paint, layer: top },
      { binding: 2, texture: c.height_, layer: top },
      { binding: 3, texture: c.phys, layer: top },
      { binding: 4, texture: c.winPaint },
      { binding: 5, texture: c.winHeight },
      { binding: 6, texture: c.winPhys },
      { binding: 7, texture: c.paint, layer: bottom },
      { binding: 8, texture: c.height_, layer: bottom },
      { binding: 9, texture: c.phys, layer: bottom },
    ]);
    const data = new ArrayBuffer(32);
    const win = c.windowSize;
    for (let y = 0; y < c.height; y += win) {
      for (let x = 0; x < c.width; x += win) {
        const rect = clampRect({ x, y, w: win, h: win }, c.width, c.height);
        new Int32Array(data, 0, 4).set([rect.x, rect.y, rect.w, rect.h]);
        new Float32Array(data, 16, 4).set([weight, this.params.scatterLen, 0, 0]);
        this.backend.writeBuffer(this.mergeUniform, 0, new Uint8Array(data));
        const rec = this.backend.beginCommands('merge');
        c.snapshot(rec, rect, undefined, bottom);
        rec.compute(this.pMerge, bg, Math.ceil(rect.w / 8), Math.ceil(rect.h / 8), 1, 'merge');
        void rec.submit();
      }
    }
  }

  /** Mark layers as possibly wet (after loading a document, undo, or a merge). */
  assumeWet(docTime: number, slots?: readonly number[]): void {
    const until = docTime + this.params.wetTau * 40;
    for (const s of slots ?? Array.from({ length: this.canvas.capacity }, (_, i) => i))
      this.wetUntil[s] = until;
  }

  destroy(): void {
    for (const b of [
      this.uniform,
      this.substrateUniform,
      this.mergeUniform,
      this.geom,
      this.order,
      this.ranges,
      this.bstate,
      this.sout,
      this.stepDs,
      this.cellStart,
      this.cellCount,
      this.cellItems,
      this.washBounds,
      this.washStaging,
      ...[...this.washSets.values()].map((s) => s.u),
    ])
      b.destroy();
    this.scanFallback.destroy();
  }
}

/**
 * GpuBackend — the thin boundary between the painting core and the GPU API.
 *
 * It is deliberately shaped like WebGPU (and like Metal): explicit resources,
 * explicit bind layouts declared in TypeScript (never inferred from shader
 * reflection), and a command recorder. Shaders are authored in WGSL only; a
 * Metal backend would consume the same bind layouts and an MSL translation of
 * each shader (see docs/ADR.md — this is a controlled port, not a compile flag).
 */

export type TextureFormat =
  'rgba16float' | 'rgba32float' | 'rgba32uint' | 'r32float' | 'rgba8unorm' | 'bgra8unorm';

export interface TextureUsage {
  storage?: boolean;
  sampled?: boolean;
  copySrc?: boolean;
  copyDst?: boolean;
  renderTarget?: boolean;
}

export interface TextureDesc {
  label: string;
  width: number;
  height: number;
  format: TextureFormat;
  usage: TextureUsage;
  /** Array layers (default 1). Layer `n` is addressed by the `layer` arguments below. */
  layers?: number;
}

export interface GpuTexture {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly format: TextureFormat;
  readonly layers: number;
  destroy(): void;
}

export interface BufferUsage {
  storage?: boolean;
  uniform?: boolean;
  copySrc?: boolean;
  copyDst?: boolean;
  mapRead?: boolean;
}

export interface BufferDesc {
  label: string;
  size: number;
  usage: BufferUsage;
}

export interface GpuBuffer {
  readonly label: string;
  readonly size: number;
  destroy(): void;
}

export interface GpuSampler {
  readonly label: string;
}

export type BindingKind =
  'uniform' | 'storage-read' | 'storage-rw' | 'texture' | 'storage-texture-write' | 'sampler';

export interface BindingDesc {
  binding: number;
  kind: BindingKind;
  /** Required for storage textures; for sampled textures decides filterability (r32float is unfilterable). */
  format?: TextureFormat;
  /** A sampled texture bound as a whole 2D array (`texture_2d_array`). */
  array?: boolean;
}

export interface ComputePipelineDesc {
  label: string;
  code: string;
  entry: string;
  bindings: BindingDesc[];
}

export interface RenderPipelineDesc {
  label: string;
  code: string;
  vertexEntry: string;
  fragmentEntry: string;
  bindings: BindingDesc[];
  targetFormat: TextureFormat;
}

export interface ComputePipeline {
  readonly label: string;
}
export interface RenderPipeline {
  readonly label: string;
}
export interface BindGroup {
  readonly label: string;
}

export type BindResource =
  | { binding: number; buffer: GpuBuffer; offset?: number; size?: number }
  /** `layer` binds one array layer as a 2D texture; `array` binds every layer as a 2D array. */
  | { binding: number; texture: GpuTexture; layer?: number; array?: boolean }
  | { binding: number; sampler: GpuSampler };

export type RenderTarget = { kind: 'surface' } | { kind: 'texture'; texture: GpuTexture };

export interface CommandRecorder {
  /** One compute pass per call so each pass can be timed individually. */
  compute(
    pipeline: ComputePipeline,
    bindGroup: BindGroup,
    workgroupsX: number,
    workgroupsY?: number,
    workgroupsZ?: number,
    timingLabel?: string,
  ): void;
  copyTextureToTexture(
    src: GpuTexture,
    srcX: number,
    srcY: number,
    dst: GpuTexture,
    dstX: number,
    dstY: number,
    width: number,
    height: number,
    srcLayer?: number,
    dstLayer?: number,
  ): void;
  copyTextureToBuffer(
    src: GpuTexture,
    x: number,
    y: number,
    width: number,
    height: number,
    dst: GpuBuffer,
    dstOffset: number,
    bytesPerRow: number,
    layer?: number,
  ): void;
  copyBufferToBuffer(
    src: GpuBuffer,
    srcOffset: number,
    dst: GpuBuffer,
    dstOffset: number,
    size: number,
  ): void;
  render(
    target: RenderTarget,
    pipeline: RenderPipeline,
    bindGroup: BindGroup,
    vertexCount: number,
    clearColor?: [number, number, number, number],
    timingLabel?: string,
  ): void;
  /** Submits the recorded work. Resolves with per-pass GPU timings when timing was requested and is supported. */
  submit(): Promise<Map<string, number> | null>;
}

export interface GpuLimits {
  maxTextureDimension2D: number;
  maxStorageBufferBindingSize: number;
  maxBufferSize: number;
  maxComputeWorkgroupsPerDimension: number;
  maxStorageTexturesPerShaderStage: number;
}

export interface GpuCapabilities {
  limits: GpuLimits;
  timestampQuery: boolean;
  shaderF16: boolean;
  adapter: { vendor: string; architecture: string; description: string; isFallback: boolean };
}

export interface DiagnosticEvent {
  time: number;
  kind: 'info' | 'shader-warning' | 'shader-error' | 'error' | 'lost';
  message: string;
}

export interface GpuDiagnostics {
  readonly events: readonly DiagnosticEvent[];
  readonly errorCount: number;
}

export interface GpuBackend {
  readonly kind: 'webgpu';
  readonly caps: GpuCapabilities;
  readonly surfaceFormat: TextureFormat;
  readonly diagnostics: GpuDiagnostics;

  createTexture(desc: TextureDesc): GpuTexture;
  createBuffer(desc: BufferDesc): GpuBuffer;
  createSampler(desc: { label: string; filter: 'linear' | 'nearest' }): GpuSampler;
  writeBuffer(buffer: GpuBuffer, offset: number, data: ArrayBufferView): void;
  writeTexture(
    texture: GpuTexture,
    x: number,
    y: number,
    width: number,
    height: number,
    data: ArrayBufferView,
    bytesPerRow: number,
    layer?: number,
  ): void;
  createComputePipeline(desc: ComputePipelineDesc): ComputePipeline;
  createRenderPipeline(desc: RenderPipelineDesc): RenderPipeline;
  createBindGroup(
    label: string,
    pipeline: ComputePipeline | RenderPipeline,
    resources: BindResource[],
  ): BindGroup;

  /** `wantTiming` enables per-pass GPU timestamps for this command list when supported. */
  beginCommands(label: string, wantTiming?: boolean): CommandRecorder;
  /** Map a MAP_READ buffer and copy out `size` bytes. */
  readBuffer(buffer: GpuBuffer, size: number): Promise<ArrayBuffer>;

  configureSurface(width: number, height: number): void;
  onLost(cb: (reason: string) => void): void;
  destroy(): void;
}

export const bytesPerPixel: Record<TextureFormat, number> = {
  rgba16float: 8,
  rgba32float: 16,
  rgba32uint: 16,
  r32float: 4,
  rgba8unorm: 4,
  bgra8unorm: 4,
};

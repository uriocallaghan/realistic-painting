import type {
  DiagnosticEvent,
  GpuDiagnostics,
  BindGroup,
  BindResource,
  BindingDesc,
  BufferDesc,
  CommandRecorder,
  ComputePipeline,
  ComputePipelineDesc,
  GpuBackend,
  GpuBuffer,
  GpuCapabilities,
  GpuSampler,
  GpuTexture,
  RenderPipeline,
  RenderPipelineDesc,
  RenderTarget,
  TextureDesc,
  TextureFormat,
} from '../Backend';

class WgTexture implements GpuTexture {
  constructor(
    readonly label: string,
    readonly width: number,
    readonly height: number,
    readonly format: TextureFormat,
    readonly native: GPUTexture,
    readonly layers = 1,
  ) {}
  destroy(): void {
    this.native.destroy();
  }
}

class WgBuffer implements GpuBuffer {
  constructor(
    readonly label: string,
    readonly size: number,
    readonly native: GPUBuffer,
  ) {}
  destroy(): void {
    this.native.destroy();
  }
}

class WgSampler implements GpuSampler {
  constructor(
    readonly label: string,
    readonly native: GPUSampler,
  ) {}
}

class WgComputePipeline implements ComputePipeline {
  constructor(
    readonly label: string,
    readonly native: GPUComputePipeline,
    readonly layout: GPUBindGroupLayout,
  ) {}
}

class WgRenderPipeline implements RenderPipeline {
  constructor(
    readonly label: string,
    readonly native: GPURenderPipeline,
    readonly layout: GPUBindGroupLayout,
  ) {}
}

class WgBindGroup implements BindGroup {
  constructor(
    readonly label: string,
    readonly native: GPUBindGroup,
  ) {}
}

const TIMESTAMP_CAPACITY = 64;

export interface WebGpuBackendOptions {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  powerPreference?: GPUPowerPreference;
}

class DiagnosticsLog implements GpuDiagnostics {
  readonly events: DiagnosticEvent[] = [];
  errorCount = 0;
  push(kind: DiagnosticEvent['kind'], message: string): void {
    if (this.events.length >= 200) this.events.shift();
    this.events.push({ time: Date.now(), kind, message });
    if (kind === 'error' || kind === 'shader-error' || kind === 'lost') this.errorCount++;
  }
}

export class WebGpuBackend implements GpuBackend {
  readonly kind = 'webgpu' as const;
  readonly surfaceFormat: TextureFormat;
  readonly diagnostics = new DiagnosticsLog();
  private lostCallbacks: Array<(reason: string) => void> = [];
  private querySet: GPUQuerySet | null = null;
  private resolveBuffer: GPUBuffer | null = null;
  private timingStaging: GPUBuffer[] = [];
  private timingBusy = new Set<GPUBuffer>();

  private constructor(
    readonly device: GPUDevice,
    readonly context: GPUCanvasContext,
    readonly caps: GpuCapabilities,
    private readonly preferredFormat: GPUTextureFormat,
  ) {
    this.surfaceFormat = preferredFormat === 'bgra8unorm' ? 'bgra8unorm' : 'rgba8unorm';
    device.lost.then((info) => {
      this.diagnostics.push('lost', `${info.reason}: ${info.message}`);
      for (const cb of this.lostCallbacks) cb(`${info.reason}: ${info.message}`);
    });
    device.addEventListener('uncapturederror', (ev) => {
      const msg = (ev as GPUUncapturedErrorEvent).error.message;
      this.diagnostics.push('error', msg);
      console.error('[linseed/webgpu]', msg);
    });
    this.diagnostics.push(
      'info',
      `adapter ${caps.adapter.vendor} ${caps.adapter.architecture} ${caps.adapter.description}; features: ${[...device.features].join(', ') || 'none'}; maxTexture2D ${caps.limits.maxTextureDimension2D}; surface ${preferredFormat}`,
    );
    if (caps.timestampQuery) {
      this.querySet = device.createQuerySet({
        label: 'pass-timestamps',
        type: 'timestamp',
        count: TIMESTAMP_CAPACITY,
      });
      this.resolveBuffer = device.createBuffer({
        label: 'timestamp-resolve',
        size: TIMESTAMP_CAPACITY * 8,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      });
      for (let i = 0; i < 8; i++) {
        this.timingStaging.push(
          device.createBuffer({
            label: `timestamp-staging-${i}`,
            size: TIMESTAMP_CAPACITY * 8,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          }),
        );
      }
    }
  }

  static isSupported(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.gpu;
  }

  static async create(opts: WebGpuBackendOptions): Promise<WebGpuBackend> {
    if (!navigator.gpu) throw new Error('WebGPU is not available in this browser.');
    const adapter = await navigator.gpu.requestAdapter({
      powerPreference: opts.powerPreference ?? 'high-performance',
    });
    if (!adapter) throw new Error('No WebGPU adapter found.');
    const features: GPUFeatureName[] = [];
    const timestampQuery = adapter.features.has('timestamp-query');
    const shaderF16 = adapter.features.has('shader-f16');
    if (timestampQuery) features.push('timestamp-query');
    const device = await adapter.requestDevice({
      label: 'linseed',
      requiredFeatures: features,
    });
    const context = opts.canvas.getContext('webgpu') as GPUCanvasContext | null;
    if (!context) throw new Error('Could not create a WebGPU canvas context.');
    const preferredFormat = navigator.gpu.getPreferredCanvasFormat();
    const info = adapter.info;
    const caps: GpuCapabilities = {
      limits: {
        maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
        maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
        maxBufferSize: adapter.limits.maxBufferSize,
        maxComputeWorkgroupsPerDimension: adapter.limits.maxComputeWorkgroupsPerDimension,
        maxStorageTexturesPerShaderStage: adapter.limits.maxStorageTexturesPerShaderStage,
      },
      timestampQuery,
      shaderF16,
      adapter: {
        vendor: info?.vendor ?? '',
        architecture: info?.architecture ?? '',
        description: info?.description ?? '',
        isFallback:
          (adapter as GPUAdapter & { isFallbackAdapter?: boolean }).isFallbackAdapter ?? false,
      },
    };
    return new WebGpuBackend(device, context, caps, preferredFormat);
  }

  configureSurface(_width: number, _height: number): void {
    this.context.configure({
      device: this.device,
      format: this.preferredFormat,
      alphaMode: 'opaque',
    });
  }

  onLost(cb: (reason: string) => void): void {
    this.lostCallbacks.push(cb);
  }

  createTexture(desc: TextureDesc): GpuTexture {
    let usage = 0;
    if (desc.usage.storage) usage |= GPUTextureUsage.STORAGE_BINDING;
    if (desc.usage.sampled) usage |= GPUTextureUsage.TEXTURE_BINDING;
    if (desc.usage.copySrc) usage |= GPUTextureUsage.COPY_SRC;
    if (desc.usage.copyDst) usage |= GPUTextureUsage.COPY_DST;
    if (desc.usage.renderTarget) usage |= GPUTextureUsage.RENDER_ATTACHMENT;
    const native = this.device.createTexture({
      label: desc.label,
      size: { width: desc.width, height: desc.height, depthOrArrayLayers: desc.layers ?? 1 },
      format: desc.format,
      usage,
    });
    return new WgTexture(
      desc.label,
      desc.width,
      desc.height,
      desc.format,
      native,
      desc.layers ?? 1,
    );
  }

  createBuffer(desc: BufferDesc): GpuBuffer {
    let usage = 0;
    if (desc.usage.storage) usage |= GPUBufferUsage.STORAGE;
    if (desc.usage.uniform) usage |= GPUBufferUsage.UNIFORM;
    if (desc.usage.copySrc) usage |= GPUBufferUsage.COPY_SRC;
    if (desc.usage.copyDst) usage |= GPUBufferUsage.COPY_DST;
    if (desc.usage.mapRead) usage |= GPUBufferUsage.MAP_READ;
    const size = Math.max(4, Math.ceil(desc.size / 4) * 4);
    const native = this.device.createBuffer({ label: desc.label, size, usage });
    return new WgBuffer(desc.label, size, native);
  }

  createSampler(desc: { label: string; filter: 'linear' | 'nearest' }): GpuSampler {
    return new WgSampler(
      desc.label,
      this.device.createSampler({
        label: desc.label,
        magFilter: desc.filter,
        minFilter: desc.filter,
        addressModeU: 'clamp-to-edge',
        addressModeV: 'clamp-to-edge',
      }),
    );
  }

  writeBuffer(buffer: GpuBuffer, offset: number, data: ArrayBufferView): void {
    const b = buffer as WgBuffer;
    const len = Math.ceil(data.byteLength / 4) * 4;
    if (len === data.byteLength) {
      this.device.queue.writeBuffer(
        b.native,
        offset,
        data.buffer as ArrayBuffer,
        data.byteOffset,
        data.byteLength,
      );
    } else {
      const padded = new Uint8Array(len);
      padded.set(new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength));
      this.device.queue.writeBuffer(b.native, offset, padded.buffer, 0, len);
    }
  }

  writeTexture(
    texture: GpuTexture,
    x: number,
    y: number,
    width: number,
    height: number,
    data: ArrayBufferView,
    bytesPerRow: number,
    layer = 0,
  ): void {
    this.device.queue.writeTexture(
      { texture: (texture as WgTexture).native, origin: { x, y, z: layer } },
      data.buffer as ArrayBuffer,
      { offset: data.byteOffset, bytesPerRow, rowsPerImage: height },
      { width, height },
    );
  }

  private makeLayout(
    label: string,
    bindings: BindingDesc[],
    visibility: GPUShaderStageFlags,
  ): GPUBindGroupLayout {
    const entries: GPUBindGroupLayoutEntry[] = bindings.map((b) => {
      const e: GPUBindGroupLayoutEntry = { binding: b.binding, visibility };
      switch (b.kind) {
        case 'uniform':
          e.buffer = { type: 'uniform' };
          break;
        case 'storage-read':
          e.buffer = { type: 'read-only-storage' };
          break;
        case 'storage-rw':
          e.buffer = { type: 'storage' };
          break;
        case 'texture':
          e.texture = {
            sampleType:
              b.format === 'rgba32uint'
                ? 'uint'
                : b.format === 'r32float' || b.format === 'rgba32float'
                  ? 'unfilterable-float'
                  : 'float',
            viewDimension: b.array ? '2d-array' : '2d',
          };
          break;
        case 'storage-texture-write':
          if (!b.format) throw new Error(`storage texture binding ${b.binding} needs a format`);
          e.storageTexture = { access: 'write-only', format: b.format };
          break;
        case 'sampler':
          e.sampler = { type: 'filtering' };
          break;
      }
      return e;
    });
    return this.device.createBindGroupLayout({ label, entries });
  }

  private shaderModule(label: string, code: string): GPUShaderModule {
    const module = this.device.createShaderModule({ label, code });
    module
      .getCompilationInfo()
      .then((info) => {
        for (const m of info.messages) {
          if (m.type === 'info') continue;
          this.diagnostics.push(
            m.type === 'error' ? 'shader-error' : 'shader-warning',
            `${label}:${m.lineNum}:${m.linePos} ${m.message}`,
          );
          if (m.type === 'error') console.error('[linseed/wgsl]', label, m.lineNum, m.message);
        }
      })
      .catch(() => undefined);
    return module;
  }

  createComputePipeline(desc: ComputePipelineDesc): ComputePipeline {
    const module = this.shaderModule(desc.label, desc.code);
    const layout = this.makeLayout(desc.label + '/layout', desc.bindings, GPUShaderStage.COMPUTE);
    const native = this.device.createComputePipeline({
      label: desc.label,
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      compute: { module, entryPoint: desc.entry },
    });
    return new WgComputePipeline(desc.label, native, layout);
  }

  createRenderPipeline(desc: RenderPipelineDesc): RenderPipeline {
    const module = this.shaderModule(desc.label, desc.code);
    const layout = this.makeLayout(
      desc.label + '/layout',
      desc.bindings,
      GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
    );
    const native = this.device.createRenderPipeline({
      label: desc.label,
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: desc.vertexEntry },
      fragment: {
        module,
        entryPoint: desc.fragmentEntry,
        targets: [{ format: desc.targetFormat }],
      },
      primitive: { topology: 'triangle-list' },
    });
    return new WgRenderPipeline(desc.label, native, layout);
  }

  createBindGroup(
    label: string,
    pipeline: ComputePipeline | RenderPipeline,
    resources: BindResource[],
  ): BindGroup {
    const layout = (pipeline as WgComputePipeline | WgRenderPipeline).layout;
    const entries: GPUBindGroupEntry[] = resources.map((r) => {
      if ('buffer' in r) {
        const b = r.buffer as WgBuffer;
        return {
          binding: r.binding,
          resource: {
            buffer: b.native,
            offset: r.offset ?? 0,
            size: r.size ?? b.size - (r.offset ?? 0),
          },
        };
      }
      if ('texture' in r) {
        const t = r.texture as WgTexture;
        const view =
          r.layer !== undefined
            ? t.native.createView({ dimension: '2d', baseArrayLayer: r.layer, arrayLayerCount: 1 })
            : r.array
              ? t.native.createView({ dimension: '2d-array' })
              : t.native.createView();
        return { binding: r.binding, resource: view };
      }
      return { binding: r.binding, resource: (r.sampler as WgSampler).native };
    });
    return new WgBindGroup(label, this.device.createBindGroup({ label, layout, entries }));
  }

  beginCommands(label: string, wantTiming = false): CommandRecorder {
    const timing = wantTiming && this.querySet !== null;
    const staging = timing
      ? (this.timingStaging.find((b) => !this.timingBusy.has(b)) ?? null)
      : null;
    return new WgRecorder(this, label, timing && staging ? staging : null);
  }

  async readBuffer(buffer: GpuBuffer, size: number): Promise<ArrayBuffer> {
    const b = buffer as WgBuffer;
    await b.native.mapAsync(GPUMapMode.READ, 0, size);
    const copy = b.native.getMappedRange(0, size).slice(0);
    b.native.unmap();
    return copy;
  }

  destroy(): void {
    this.querySet?.destroy();
    this.resolveBuffer?.destroy();
    for (const s of this.timingStaging) s.destroy();
    this.device.destroy();
  }

  /** @internal */
  _timing() {
    return { querySet: this.querySet, resolveBuffer: this.resolveBuffer, busy: this.timingBusy };
  }
}

class WgRecorder implements CommandRecorder {
  private readonly encoder: GPUCommandEncoder;
  private readonly labels: string[] = [];
  private queryIndex = 0;

  constructor(
    private readonly backend: WebGpuBackend,
    label: string,
    private readonly staging: GPUBuffer | null,
  ) {
    this.encoder = backend.device.createCommandEncoder({ label });
  }

  private timestampWrites(label?: string): GPUComputePassTimestampWrites | undefined {
    const { querySet } = this.backend._timing();
    if (!this.staging || !querySet || !label || this.queryIndex + 2 > TIMESTAMP_CAPACITY)
      return undefined;
    const begin = this.queryIndex;
    this.queryIndex += 2;
    this.labels.push(label);
    return { querySet, beginningOfPassWriteIndex: begin, endOfPassWriteIndex: begin + 1 };
  }

  compute(
    pipeline: ComputePipeline,
    bindGroup: BindGroup,
    x: number,
    y = 1,
    z = 1,
    timingLabel?: string,
  ): void {
    if (x <= 0 || y <= 0 || z <= 0) return;
    const pass = this.encoder.beginComputePass({
      label: pipeline.label,
      timestampWrites: this.timestampWrites(timingLabel),
    });
    pass.setPipeline((pipeline as WgComputePipeline).native);
    pass.setBindGroup(0, (bindGroup as WgBindGroup).native);
    pass.dispatchWorkgroups(x, y, z);
    pass.end();
  }

  copyTextureToTexture(
    src: GpuTexture,
    sx: number,
    sy: number,
    dst: GpuTexture,
    dx: number,
    dy: number,
    w: number,
    h: number,
    srcLayer = 0,
    dstLayer = 0,
  ): void {
    if (w <= 0 || h <= 0) return;
    this.encoder.copyTextureToTexture(
      { texture: (src as WgTexture).native, origin: { x: sx, y: sy, z: srcLayer } },
      { texture: (dst as WgTexture).native, origin: { x: dx, y: dy, z: dstLayer } },
      { width: w, height: h },
    );
  }

  copyTextureToBuffer(
    src: GpuTexture,
    x: number,
    y: number,
    w: number,
    h: number,
    dst: GpuBuffer,
    dstOffset: number,
    bytesPerRow: number,
    layer = 0,
  ): void {
    this.encoder.copyTextureToBuffer(
      { texture: (src as WgTexture).native, origin: { x, y, z: layer } },
      { buffer: (dst as WgBuffer).native, offset: dstOffset, bytesPerRow, rowsPerImage: h },
      { width: w, height: h },
    );
  }

  copyBufferToBuffer(
    src: GpuBuffer,
    srcOffset: number,
    dst: GpuBuffer,
    dstOffset: number,
    size: number,
  ): void {
    this.encoder.copyBufferToBuffer(
      (src as WgBuffer).native,
      srcOffset,
      (dst as WgBuffer).native,
      dstOffset,
      size,
    );
  }

  render(
    target: RenderTarget,
    pipeline: RenderPipeline,
    bindGroup: BindGroup,
    vertexCount: number,
    clearColor?: [number, number, number, number],
    timingLabel?: string,
  ): void {
    const view =
      target.kind === 'surface'
        ? this.backend.context.getCurrentTexture().createView()
        : (target.texture as WgTexture).native.createView();
    const pass = this.encoder.beginRenderPass({
      label: pipeline.label,
      colorAttachments: [
        {
          view,
          loadOp: clearColor ? 'clear' : 'load',
          clearValue: clearColor
            ? { r: clearColor[0], g: clearColor[1], b: clearColor[2], a: clearColor[3] }
            : undefined,
          storeOp: 'store',
        },
      ],
      timestampWrites: this.timestampWrites(timingLabel) as
        GPURenderPassTimestampWrites | undefined,
    });
    pass.setPipeline((pipeline as WgRenderPipeline).native);
    pass.setBindGroup(0, (bindGroup as WgBindGroup).native);
    pass.draw(vertexCount);
    pass.end();
  }

  async submit(): Promise<Map<string, number> | null> {
    const { querySet, resolveBuffer, busy } = this.backend._timing();
    const count = this.queryIndex;
    const staging = this.staging;
    if (staging && querySet && resolveBuffer && count > 0) {
      this.encoder.resolveQuerySet(querySet, 0, count, resolveBuffer, 0);
      this.encoder.copyBufferToBuffer(resolveBuffer, 0, staging, 0, count * 8);
      busy.add(staging);
    }
    this.backend.device.queue.submit([this.encoder.finish()]);
    if (!(staging && count > 0)) return null;
    try {
      await staging.mapAsync(GPUMapMode.READ, 0, count * 8);
      const ts = new BigUint64Array(staging.getMappedRange(0, count * 8).slice(0));
      staging.unmap();
      const out = new Map<string, number>();
      for (let i = 0; i < this.labels.length; i++) {
        const ns = Number(ts[i * 2 + 1]! - ts[i * 2]!);
        out.set(this.labels[i]!, (out.get(this.labels[i]!) ?? 0) + ns / 1e6);
      }
      return out;
    } catch {
      return null;
    } finally {
      busy.delete(staging);
    }
  }
}

/**
 * Studio renderer. Draws the physical surface through the view transform with
 * a rotatable key light, a fill light and relief-occluded ambient light.
 */
import type { StudioLight, StudioLightInput } from '@linseed/schema';
import type {
  BindGroup,
  CommandRecorder,
  GpuBackend,
  GpuBuffer,
  GpuSampler,
  GpuTexture,
  RenderPipeline,
  RenderTarget,
  TextureFormat,
} from '../gpu/Backend';
import { composeShader } from '../gpu/ShaderCatalog';
import { lightDirection } from './light';
import { IMPASTO_GAIN } from '../stroke/constants';
import { GROUND_REF, type CanvasState } from '../canvas/CanvasState';

export type ViewMode = 'rendered' | 'height' | 'pigment' | 'wetness' | 'normals';
const VIEW_MODE_INDEX: Record<ViewMode, number> = {
  rendered: 0,
  height: 1,
  pigment: 2,
  wetness: 3,
  normals: 4,
};

/** Canvas → screen: screen = R(rotation) · scale · canvas + (tx, ty). All in pixels. */
export interface ViewTransform {
  scale: number;
  rotation: number;
  tx: number;
  ty: number;
}

export interface RenderOptions {
  target: RenderTarget;
  targetFormat: TextureFormat;
  width: number;
  height: number;
  view: ViewTransform;
  light: StudioLightInput;
  mode: ViewMode;
  exposure: number;
  background: [number, number, number];
  /** Linear colour of the primed ground (default: white-primed linen). */
  ground?: [number, number, number];
  /** Optical scattering length of a paint film, µm (SimParams.scatterLen). */
  scatterLen?: number;
  timingLabel?: string;
}

export function invertView(v: ViewTransform): {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
} {
  // screen = M·canvas + t, M = s·R → canvas = M⁻¹·(screen − t)
  const cos = Math.cos(v.rotation);
  const sin = Math.sin(v.rotation);
  const is = 1 / v.scale;
  // M⁻¹ = (1/s)·Rᵀ
  const a = cos * is;
  const b = sin * is; // row 0: [a, b]  → canvas.x = a·sx + b·sy + e
  const c = -sin * is;
  const d = cos * is; //  row 1: [c, d]  → canvas.y = c·sx + d·sy + f
  const e = -(a * v.tx + b * v.ty);
  const f = -(c * v.tx + d * v.ty);
  return { a, b, c, d, e, f };
}

export function canvasToScreen(v: ViewTransform, x: number, y: number): [number, number] {
  const cos = Math.cos(v.rotation);
  const sin = Math.sin(v.rotation);
  return [v.scale * (cos * x - sin * y) + v.tx, v.scale * (sin * x + cos * y) + v.ty];
}

export function screenToCanvas(v: ViewTransform, sx: number, sy: number): [number, number] {
  const m = invertView(v);
  return [m.a * sx + m.b * sy + m.e, m.c * sx + m.d * sy + m.f];
}

export class Renderer {
  private readonly pipelines = new Map<TextureFormat, RenderPipeline>();
  private readonly bindGroups = new Map<TextureFormat, BindGroup>();
  private boundGeneration = -1;
  private readonly uniform: GpuBuffer;
  private readonly data = new ArrayBuffer(176);
  private readonly f32 = new Float32Array(this.data);
  private readonly u32 = new Uint32Array(this.data);
  private readonly sampler: GpuSampler;

  constructor(
    private readonly backend: GpuBackend,
    private readonly canvas: CanvasState,
  ) {
    this.uniform = backend.createBuffer({
      label: 'render-uniforms',
      size: 176,
      usage: { uniform: true, copyDst: true },
    });
    this.sampler = backend.createSampler({ label: 'linear', filter: 'linear' });
  }

  private pipelineFor(format: TextureFormat): RenderPipeline {
    let p = this.pipelines.get(format);
    if (!p) {
      p = this.backend.createRenderPipeline({
        label: `render-${format}`,
        code: composeShader('render'),
        vertexEntry: 'vs_main',
        fragmentEntry: 'fs_main',
        targetFormat: format,
        bindings: [
          { binding: 0, kind: 'uniform' },
          { binding: 1, kind: 'sampler' },
          { binding: 2, kind: 'texture', format: 'rgba16float', array: true },
          { binding: 3, kind: 'texture', format: 'rgba16float' },
          { binding: 4, kind: 'texture', format: 'rgba16float', array: true },
          { binding: 5, kind: 'texture', format: 'rgba8unorm' },
          { binding: 6, kind: 'texture', format: 'r32float', array: true },
          { binding: 7, kind: 'uniform' },
          { binding: 8, kind: 'texture', format: 'rgba32float' },
          { binding: 9, kind: 'texture', format: 'rgba16float' },
        ],
      });
      this.pipelines.set(format, p);
    }
    return p;
  }

  private bindGroupFor(format: TextureFormat): BindGroup {
    if (this.boundGeneration !== this.canvas.generation) {
      this.bindGroups.clear();
      this.boundGeneration = this.canvas.generation;
    }
    let bg = this.bindGroups.get(format);
    if (!bg) {
      const c = this.canvas;
      bg = this.backend.createBindGroup(`bg-render-${format}`, this.pipelineFor(format), [
        { binding: 0, buffer: this.uniform },
        { binding: 1, sampler: this.sampler },
        { binding: 2, texture: c.paint, array: true },
        { binding: 3, texture: c.shade },
        { binding: 4, texture: c.phys, array: true },
        { binding: 5, texture: c.substrate },
        { binding: 6, texture: c.height_, array: true },
        { binding: 7, buffer: c.stackUniform },
        { binding: 8, texture: c.water.water },
        { binding: 9, texture: c.water.ink },
      ]);
      this.bindGroups.set(format, bg);
    }
    return bg;
  }

  /** Light direction in canvas space (the lamp is fixed to the studio, so it counter-rotates with the view). */
  static lightDirection(
    light: Pick<StudioLight, 'azimuth' | 'elevation'>,
    viewRotation: number,
  ): [number, number, number] {
    return lightDirection(light, viewRotation);
  }

  render(rec: CommandRecorder, o: RenderOptions): void {
    const m = invertView(o.view);
    const f = this.f32;
    // mat3x3f: three columns, each padded to 16 bytes. Column-major: col0 = (a, c, 0), col1 = (b, d, 0), col2 = (e, f, 1)
    f.set([m.a, m.c, 0, 0, m.b, m.d, 0, 0, m.e, m.f, 1, 0], 0);
    f.set([o.width, o.height, 1 / o.width, 1 / o.height], 12);
    f.set([this.canvas.width, this.canvas.height, this.canvas.spec.pxPitchUm, o.view.scale], 16);
    const l0 = Renderer.lightDirection(o.light, o.view.rotation);
    f.set([l0[0], l0[1], l0[2], o.light.intensity * 1.7], 20);
    const fill = Renderer.lightDirection(
      { azimuth: o.light.azimuth + Math.PI * 0.85, elevation: Math.PI * 0.4 },
      o.view.rotation,
    );
    f.set([fill[0], fill[1], fill[2], o.light.intensity * 0.5], 24);
    this.u32.set([VIEW_MODE_INDEX[o.mode], 0, this.canvas.activeSlot, 0], 28);
    f.set([o.background[0], o.background[1], o.background[2], o.exposure], 32);
    f.set(
      [
        (o.light.depth ?? 1) * IMPASTO_GAIN,
        o.light.gloss ?? 1,
        o.light.ao ?? 1,
        o.light.shadow ?? 1,
      ],
      36,
    );
    const g = o.ground ?? GROUND_REF;
    f.set([g[0], g[1], g[2], o.scatterLen ?? 18], 40);
    this.backend.writeBuffer(this.uniform, 0, new Uint8Array(this.data));
    rec.render(
      o.target,
      this.pipelineFor(o.targetFormat),
      this.bindGroupFor(o.targetFormat),
      3,
      undefined,
      o.timingLabel,
    );
  }

  /** Read an rgba8unorm texture back as tightly packed RGBA bytes. */
  static async readTexture(
    backend: GpuBackend,
    tex: GpuTexture,
  ): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
    const w = tex.width;
    const h = tex.height;
    const bytesPerRow = Math.ceil((w * 4) / 256) * 256;
    const staging = backend.createBuffer({
      label: 'readback-staging',
      size: bytesPerRow * h,
      usage: { mapRead: true, copyDst: true },
    });
    const rec = backend.beginCommands('readback');
    rec.copyTextureToBuffer(tex, 0, 0, w, h, staging, 0, bytesPerRow);
    await rec.submit();
    const buf = await backend.readBuffer(staging, bytesPerRow * h);
    const out = new Uint8ClampedArray(w * h * 4);
    const src = new Uint8Array(buf);
    for (let y = 0; y < h; y++)
      out.set(src.subarray(y * bytesPerRow, y * bytesPerRow + w * 4), y * w * 4);
    staging.destroy();
    // bgra surfaces are never read here; frame textures are rgba8unorm.
    return { width: w, height: h, data: out };
  }

  /** Render the document 1:1 into an offscreen texture and read it back as RGBA8. */
  async renderToPixels(
    light: StudioLightInput,
    exposure: number,
    surface: Pick<RenderOptions, 'ground' | 'scatterLen'> = {},
  ): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const tex: GpuTexture = this.backend.createTexture({
      label: 'export',
      width: w,
      height: h,
      format: 'rgba8unorm',
      usage: { renderTarget: true, copySrc: true },
    });
    const rec = this.backend.beginCommands('export');
    this.render(rec, {
      target: { kind: 'texture', texture: tex },
      targetFormat: 'rgba8unorm',
      width: w,
      height: h,
      view: { scale: 1, rotation: 0, tx: 0, ty: 0 },
      light,
      mode: 'rendered',
      exposure,
      background: [0, 0, 0],
      ...surface,
    });
    await rec.submit();
    const px = await Renderer.readTexture(this.backend, tex);
    tex.destroy();
    return px;
  }

  destroy(): void {
    this.uniform.destroy();
  }
}

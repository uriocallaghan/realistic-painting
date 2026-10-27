/**
 * Studio renderer. Draws the physical surface through the view transform with
 * a rotatable key light, a fill light and relief-occluded ambient light.
 */
import Foundation

enum ViewMode: String, Codable, CaseIterable {
  case rendered, height, pigment, wetness, normals
}

private func viewModeIndex(_ m: ViewMode) -> UInt32 {
  switch m {
  case .rendered: return 0
  case .height: return 1
  case .pigment: return 2
  case .wetness: return 3
  case .normals: return 4
  }
}

/** Canvas → screen: screen = R(rotation) · scale · canvas + (tx, ty). All in pixels. */
struct ViewTransform: Equatable {
  var scale: Double
  var rotation: Double
  var tx: Double
  var ty: Double
}

struct RenderOptions {
  var target: RenderTarget
  var targetFormat: TextureFormat
  var width: Int
  var height: Int
  var view: ViewTransform
  var light: StudioLight
  var mode: ViewMode
  var exposure: Double
  var background: (Double, Double, Double)
  /** Linear colour of the primed ground (default: white-primed linen). */
  var ground: (Double, Double, Double)? = nil
  /** Optical scattering length of a paint film, µm (SimParams.scatterLen). */
  var scatterLen: Double? = nil
  var timingLabel: String? = nil
}

/** Tightly packed RGBA8 pixels (the TS `{ width, height, data: Uint8ClampedArray }`). */
struct ImagePixels {
  var width: Int
  var height: Int
  var data: [UInt8]
}

func invertView(_ v: ViewTransform) -> (a: Double, b: Double, c: Double, d: Double, e: Double, f: Double) {
  // screen = M·canvas + t, M = s·R → canvas = M⁻¹·(screen − t)
  let cosr = cos(v.rotation)
  let sinr = sin(v.rotation)
  let iscale = 1 / v.scale
  // M⁻¹ = (1/s)·Rᵀ
  let a = cosr * iscale
  let b = sinr * iscale  // row 0: [a, b]  → canvas.x = a·sx + b·sy + e
  let c = -sinr * iscale
  let d = cosr * iscale  //  row 1: [c, d]  → canvas.y = c·sx + d·sy + f
  let e = -(a * v.tx + b * v.ty)
  let f = -(c * v.tx + d * v.ty)
  return (a, b, c, d, e, f)
}

func canvasToScreen(_ v: ViewTransform, _ x: Double, _ y: Double) -> (Double, Double) {
  let cosr = cos(v.rotation)
  let sinr = sin(v.rotation)
  return (v.scale * (cosr * x - sinr * y) + v.tx, v.scale * (sinr * x + cosr * y) + v.ty)
}

func screenToCanvas(_ v: ViewTransform, _ sx: Double, _ sy: Double) -> (Double, Double) {
  let m = invertView(v)
  return (m.a * sx + m.b * sy + m.e, m.c * sx + m.d * sy + m.f)
}

final class Renderer {
  private var pipelines: [TextureFormat: RenderPipeline] = [:]
  private var bindGroups: [TextureFormat: BindGroup] = [:]
  private var boundGeneration = -1
  private let uniform: GpuBuffer
  /** 176 bytes: 44 words, f32 except words 28..31 (u32). */
  private var data = [Float](repeating: 0, count: 44)
  private let sampler: GpuSampler
  private let backend: MetalBackend
  private let canvas: CanvasState

  init(_ backend: MetalBackend, _ canvas: CanvasState) {
    self.backend = backend
    self.canvas = canvas
    uniform = backend.createBuffer(BufferDesc(label: "render-uniforms", size: 176, usage: [.uniform, .copyDst]))
    sampler = backend.createSampler(label: "linear", filter: .linear)
  }

  private func pipelineFor(_ format: TextureFormat) -> RenderPipeline {
    if let p = pipelines[format] { return p }
    let p = backend.createRenderPipeline(
      RenderPipelineDesc(
        label: "render-\(format.rawValue)",
        vertexShader: "render.vs_main",
        fragmentShader: "render.fs_main",
        bindings: [
          BindingDesc(binding: 0, kind: .uniform),
          BindingDesc(binding: 1, kind: .sampler),
          BindingDesc(binding: 2, kind: .texture, format: .rgba16float, array: true),
          BindingDesc(binding: 3, kind: .texture, format: .rgba16float),
          BindingDesc(binding: 4, kind: .texture, format: .rgba16float, array: true),
          BindingDesc(binding: 5, kind: .texture, format: .rgba8unorm),
          BindingDesc(binding: 6, kind: .texture, format: .r32float, array: true),
          BindingDesc(binding: 7, kind: .uniform),
          BindingDesc(binding: 8, kind: .texture, format: .rgba32uint),
        ],
        targetFormat: format))
    pipelines[format] = p
    return p
  }

  private func bindGroupFor(_ format: TextureFormat) -> BindGroup {
    if boundGeneration != canvas.generation {
      bindGroups.removeAll()
      boundGeneration = canvas.generation
    }
    if let bg = bindGroups[format] { return bg }
    let c = canvas
    let bg = backend.createBindGroup(
      "bg-render-\(format.rawValue)", pipelineFor(format),
      [
        .buffer(0, uniform),
        .sampler(1, sampler),
        .textureArray(2, c.paint),
        .texture(3, c.shade),
        .textureArray(4, c.phys),
        .texture(5, c.substrate),
        .textureArray(6, c.height_),
        .buffer(7, c.stackUniform),
        .texture(8, c.water.water),
      ])
    bindGroups[format] = bg
    return bg
  }

  /** Light direction in canvas space (the lamp is fixed to the studio, so it counter-rotates with the view). */
  static func lightDirection(_ light: StudioLight, _ viewRotation: Double) -> (Double, Double, Double) {
    VerbenaStudio_lightDirection(azimuth: light.azimuth, elevation: light.elevation, viewRotation)
  }

  func render(_ rec: CommandRecorder, _ o: RenderOptions) {
    let m = invertView(o.view)
    // mat3x3f: three columns, each padded to 16 bytes. Column-major: col0 = (a, c, 0), col1 = (b, d, 0), col2 = (e, f, 1)
    set(0, m.a, m.c, 0, 0)
    set(4, m.b, m.d, 0, 0)
    set(8, m.e, m.f, 1, 0)
    set(12, Double(o.width), Double(o.height), 1 / Double(o.width), 1 / Double(o.height))
    set(16, Double(canvas.width), Double(canvas.height), Double(canvas.spec.pxPitchUm), o.view.scale)
    let l0 = Renderer.lightDirection(o.light, o.view.rotation)
    set(20, l0.0, l0.1, l0.2, o.light.intensity * 1.7)
    let fill = VerbenaStudio_lightDirection(
      azimuth: o.light.azimuth + Double.pi * 0.85, elevation: Double.pi * 0.4, o.view.rotation)
    set(24, fill.0, fill.1, fill.2, o.light.intensity * 0.5)
    data[28] = Float(bitPattern: viewModeIndex(o.mode))
    data[29] = Float(bitPattern: 0)
    data[30] = Float(bitPattern: UInt32(canvas.activeSlot))
    data[31] = Float(bitPattern: 0)
    set(32, o.background.0, o.background.1, o.background.2, o.exposure)
    set(
      36,
      ((o.light.depth as Double?) ?? 1) * IMPASTO_GAIN,
      (o.light.gloss as Double?) ?? 1,
      (o.light.ao as Double?) ?? 1,
      (o.light.shadow as Double?) ?? 1)
    let g = o.ground ?? GROUND_REF
    set(40, g.0, g.1, g.2, o.scatterLen ?? 18)
    backend.writeBuffer(uniform, 0, data)
    rec.render(
      o.target, pipelineFor(o.targetFormat), bindGroupFor(o.targetFormat), vertexCount: 3, clearColor: nil,
      timingLabel: o.timingLabel)
  }

  @inline(__always)
  private func set(_ at: Int, _ x: Double, _ y: Double, _ z: Double, _ w: Double) {
    data[at] = Float(x)
    data[at + 1] = Float(y)
    data[at + 2] = Float(z)
    data[at + 3] = Float(w)
  }

  /** Read an rgba8unorm texture back as tightly packed RGBA bytes. */
  static func readTexture(_ backend: MetalBackend, _ tex: GpuTexture) async -> ImagePixels {
    let w = tex.width
    let h = tex.height
    let bytesPerRow = ((w * 4 + 255) / 256) * 256
    let staging = backend.createBuffer(
      BufferDesc(label: "readback-staging", size: bytesPerRow * h, usage: [.mapRead, .copyDst]))
    let rec = backend.beginCommands("readback")
    rec.copyTextureToBuffer(tex, 0, 0, w, h, staging, 0, bytesPerRow: bytesPerRow)
    await rec.submitAndWait()
    let src = await backend.readBuffer(staging, bytesPerRow * h)
    var out = [UInt8](repeating: 0, count: w * h * 4)
    out.withUnsafeMutableBytes { dst in
      src.withUnsafeBytes { s in
        for y in 0..<h {
          memcpy(dst.baseAddress! + y * w * 4, s.baseAddress! + y * bytesPerRow, w * 4)
        }
      }
    }
    staging.destroy()
    // bgra surfaces are never read here; frame textures are rgba8unorm.
    return ImagePixels(width: w, height: h, data: out)
  }

  /** Render the document 1:1 into an offscreen texture and read it back as RGBA8. */
  func renderToPixels(
    _ light: StudioLight, _ exposure: Double, ground: (Double, Double, Double)? = nil, scatterLen: Double? = nil
  ) async -> ImagePixels {
    let w = canvas.width
    let h = canvas.height
    let tex = backend.createTexture(
      TextureDesc(label: "export", width: w, height: h, format: .rgba8unorm, usage: [.renderTarget, .copySrc]))
    let rec = backend.beginCommands("export")
    render(
      rec,
      RenderOptions(
        target: .texture(tex), targetFormat: .rgba8unorm, width: w, height: h,
        view: ViewTransform(scale: 1, rotation: 0, tx: 0, ty: 0), light: light, mode: .rendered,
        exposure: exposure, background: (0, 0, 0), ground: ground, scatterLen: scatterLen))
    await rec.submitAndWait()
    let px = await Renderer.readTexture(backend, tex)
    tex.destroy()
    return px
  }

  func destroy() {
    uniform.destroy()
  }
}

/** The free `lightDirection` of light.swift, reachable inside `Renderer` (whose static method shadows it). */
@inline(__always)
private func VerbenaStudio_lightDirection(azimuth: Double, elevation: Double, _ viewRotation: Double) -> (
  Double, Double, Double
) {
  lightDirection(azimuth: azimuth, elevation: elevation, viewRotation)
}

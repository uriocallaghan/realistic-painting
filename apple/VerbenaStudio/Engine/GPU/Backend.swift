/**
 * GpuBackend — the thin boundary between the painting core and Metal.
 *
 * The Swift twin of packages/engine/src/gpu/Backend.ts: the same resources,
 * bind layouts and command recorder, so every engine module ports 1:1. Shaders
 * are not compiled here: packages/tools/emit-msl.mjs translates the WGSL into
 * MSL, Xcode compiles it offline into default.metallib, and a pipeline names
 * its entry point by `ShaderCatalog` key.
 */
import Metal
import QuartzCore

enum TextureFormat: String {
  case rgba16float, rgba32float, rgba32uint, r32float, rgba8unorm, bgra8unorm

  var mtl: MTLPixelFormat {
    switch self {
    case .rgba16float: return .rgba16Float
    case .rgba32float: return .rgba32Float
    case .rgba32uint: return .rgba32Uint
    case .r32float: return .r32Float
    case .rgba8unorm: return .rgba8Unorm
    case .bgra8unorm: return .bgra8Unorm
    }
  }

  var bytesPerPixel: Int {
    switch self {
    case .rgba16float: return 8
    case .rgba32float, .rgba32uint: return 16
    case .r32float, .rgba8unorm, .bgra8unorm: return 4
    }
  }
}

struct TextureUsage: OptionSet {
  let rawValue: Int
  static let storage = TextureUsage(rawValue: 1)
  static let sampled = TextureUsage(rawValue: 2)
  static let copySrc = TextureUsage(rawValue: 4)
  static let copyDst = TextureUsage(rawValue: 8)
  static let renderTarget = TextureUsage(rawValue: 16)
}

struct TextureDesc {
  var label: String
  var width: Int
  var height: Int
  var format: TextureFormat
  var usage: TextureUsage
  /** Array layers (default 1). Layer `n` is addressed by the `layer` arguments below. */
  var layers: Int = 1
}

final class GpuTexture {
  let label: String
  let width: Int
  let height: Int
  let format: TextureFormat
  let layers: Int
  let mtl: MTLTexture
  private var layerViews: [Int: MTLTexture] = [:]
  private var arrayView: MTLTexture?

  init(desc: TextureDesc, mtl: MTLTexture) {
    label = desc.label
    width = desc.width
    height = desc.height
    format = desc.format
    layers = max(1, desc.layers)
    self.mtl = mtl
  }

  /** One array layer as a plain 2D texture. */
  func view(layer: Int) -> MTLTexture {
    if layers == 1 && layer == 0 { return mtl }
    if let v = layerViews[layer] { return v }
    let v = mtl.makeTextureView(
      pixelFormat: mtl.pixelFormat, textureType: .type2D, levels: 0..<1, slices: layer..<(layer + 1))!
    layerViews[layer] = v
    return v
  }

  /** Every layer as a 2D array (also for single-layer textures). */
  func viewAsArray() -> MTLTexture {
    if mtl.textureType == .type2DArray { return mtl }
    if let v = arrayView { return v }
    let v = mtl.makeTextureView(
      pixelFormat: mtl.pixelFormat, textureType: .type2DArray, levels: 0..<1, slices: 0..<1)!
    arrayView = v
    return v
  }

  var byteSize: Int { width * height * layers * format.bytesPerPixel }

  /** Metal frees the texture when the last reference goes; kept for parity with the web engine. */
  func destroy() {}
}

struct BufferUsage: OptionSet {
  let rawValue: Int
  static let storage = BufferUsage(rawValue: 1)
  static let uniform = BufferUsage(rawValue: 2)
  static let copySrc = BufferUsage(rawValue: 4)
  static let copyDst = BufferUsage(rawValue: 8)
  static let mapRead = BufferUsage(rawValue: 16)
}

struct BufferDesc {
  var label: String
  var size: Int
  var usage: BufferUsage
}

final class GpuBuffer {
  let label: String
  let size: Int
  let mtl: MTLBuffer
  init(label: String, size: Int, mtl: MTLBuffer) {
    self.label = label
    self.size = size
    self.mtl = mtl
  }
  func destroy() {}
}

final class GpuSampler {
  let label: String
  let mtl: MTLSamplerState
  init(label: String, mtl: MTLSamplerState) {
    self.label = label
    self.mtl = mtl
  }
}

enum SamplerFilter { case linear, nearest }

enum BindingKind {
  case uniform, storageRead, storageRW, texture, storageTextureWrite, sampler
}

struct BindingDesc {
  var binding: Int
  var kind: BindingKind
  /** Required for storage textures; for sampled textures decides filterability. */
  var format: TextureFormat? = nil
  /** A sampled texture bound as a whole 2D array (`texture_2d_array`). */
  var array: Bool = false
}

struct ComputePipelineDesc {
  var label: String
  /** `ShaderCatalog` key of the entry point, e.g. "deposit__km_lite.main". */
  var shader: String
  var bindings: [BindingDesc]
}

struct RenderPipelineDesc {
  var label: String
  /** `ShaderCatalog` keys of the two entry points. */
  var vertexShader: String
  var fragmentShader: String
  var bindings: [BindingDesc]
  var targetFormat: TextureFormat
}

final class ComputePipeline {
  let label: String
  let state: MTLComputePipelineState
  let entry: ShaderEntry
  init(label: String, state: MTLComputePipelineState, entry: ShaderEntry) {
    self.label = label
    self.state = state
    self.entry = entry
  }
}

final class RenderPipeline {
  let label: String
  let state: MTLRenderPipelineState
  let sizedBuffers: [Int]
  init(label: String, state: MTLRenderPipelineState, sizedBuffers: [Int]) {
    self.label = label
    self.state = state
    self.sizedBuffers = sizedBuffers
  }
}

enum BindResource {
  case buffer(binding: Int, buffer: GpuBuffer, offset: Int = 0, size: Int? = nil)
  /** `layer` binds one array layer as a 2D texture; `array` binds every layer as a 2D array. */
  case texture(binding: Int, texture: GpuTexture, layer: Int? = nil, array: Bool = false)
  case sampler(binding: Int, sampler: GpuSampler)

  static func buffer(_ binding: Int, _ buffer: GpuBuffer) -> BindResource {
    .buffer(binding: binding, buffer: buffer)
  }
  static func texture(_ binding: Int, _ texture: GpuTexture, layer: Int? = nil) -> BindResource {
    .texture(binding: binding, texture: texture, layer: layer)
  }
  static func textureArray(_ binding: Int, _ texture: GpuTexture) -> BindResource {
    .texture(binding: binding, texture: texture, array: true)
  }
  static func sampler(_ binding: Int, _ sampler: GpuSampler) -> BindResource {
    .sampler(binding: binding, sampler: sampler)
  }
}

/** Resources resolved to Metal slots once, at creation, so encoding is a few setter calls. */
final class BindGroup {
  let label: String
  var buffers: [(slot: Int, buffer: MTLBuffer, offset: Int)] = []
  var textures: [(slot: Int, texture: MTLTexture)] = []
  var samplers: [(slot: Int, sampler: MTLSamplerState)] = []
  /** naga's `_mslBufferSizes`: byte length of every runtime-sized buffer, in struct order. */
  var sizes: [UInt32] = []

  init(label: String) { self.label = label }
}

enum RenderTarget {
  case surface
  case texture(GpuTexture)
}

struct GpuLimits {
  var maxTextureDimension2D: Int
  var maxStorageBufferBindingSize: Int
  var maxBufferSize: Int
  var maxComputeWorkgroupsPerDimension: Int
  var maxStorageTexturesPerShaderStage: Int
}

struct GpuCapabilities {
  var limits: GpuLimits
  var timestampQuery: Bool
  var shaderF16: Bool
  var adapter: (vendor: String, architecture: String, description: String, isFallback: Bool)
}

struct DiagnosticEvent {
  enum Kind { case info, shaderWarning, shaderError, error, lost }
  var time: TimeInterval
  var kind: Kind
  var message: String
}

final class GpuDiagnostics {
  private(set) var events: [DiagnosticEvent] = []
  private(set) var errorCount = 0
  func push(_ kind: DiagnosticEvent.Kind, _ message: String) {
    if kind == .error || kind == .shaderError || kind == .lost { errorCount += 1 }
    events.append(DiagnosticEvent(time: CACurrentMediaTime(), kind: kind, message: message))
    if events.count > 200 { events.removeFirst(events.count - 200) }
  }
}

enum GpuError: Error {
  case noDevice
  case missingShader(String)
}

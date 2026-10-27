/**
 * MetalBackend — GpuBackend on Metal.
 *
 * Mirrors WebGPU queue semantics, which the engine relies on: `writeBuffer` and
 * `writeTexture` land before any later `submit` and after every earlier one.
 * Uploads are staged in shared memory and copied by a blit pass in an upload
 * command buffer that is committed just ahead of the next submit. Buffers live
 * in shared (unified) memory, textures in private memory.
 */
import Metal
import QuartzCore

final class MetalBackend {
  let device: MTLDevice
  let queue: MTLCommandQueue
  let library: MTLLibrary
  let caps: GpuCapabilities
  let diagnostics = GpuDiagnostics()
  let surfaceFormat: TextureFormat = .bgra8unorm

  /** Hands the recorder the drawable to render `.surface` into (set by the canvas view each frame). */
  var currentDrawable: (() -> CAMetalDrawable?)?

  private var uploadCB: MTLCommandBuffer?
  private var uploadBlit: MTLBlitCommandEncoder?
  private let staging: StagingPool
  private var lostHandlers: [(String) -> Void] = []
  private var computeCache: [String: MTLComputePipelineState] = [:]
  private(set) var lastSubmitted: MTLCommandBuffer?

  static func create() throws -> MetalBackend {
    guard let device = MTLCreateSystemDefaultDevice() else { throw GpuError.noDevice }
    return try MetalBackend(device: device)
  }

  init(device: MTLDevice) throws {
    self.device = device
    guard let q = device.makeCommandQueue(maxCommandBufferCount: 16) else { throw GpuError.noDevice }
    queue = q
    queue.label = "verbena"
    library = try device.makeDefaultLibrary(bundle: .main)
    staging = StagingPool(device: device)
    let apple7 = device.supportsFamily(.apple7)
    caps = GpuCapabilities(
      limits: GpuLimits(
        maxTextureDimension2D: device.supportsFamily(.apple3) ? 16384 : 8192,
        maxStorageBufferBindingSize: min(device.maxBufferLength, 1 << 30),
        maxBufferSize: device.maxBufferLength,
        maxComputeWorkgroupsPerDimension: 65535,
        maxStorageTexturesPerShaderStage: 31),
      timestampQuery: false,
      shaderF16: true,
      adapter: (
        vendor: "apple", architecture: apple7 ? "apple7+" : "apple6", description: device.name,
        isFallback: false))
  }

  /* ------------------------------------------------------------ resources */

  func createTexture(_ desc: TextureDesc) -> GpuTexture {
    let d = MTLTextureDescriptor()
    let layers = max(1, desc.layers)
    d.textureType = layers > 1 ? .type2DArray : .type2D
    d.pixelFormat = desc.format.mtl
    d.width = max(1, desc.width)
    d.height = max(1, desc.height)
    d.arrayLength = layers
    d.storageMode = .private
    var usage: MTLTextureUsage = []
    if desc.usage.contains(.sampled) || desc.usage.contains(.copySrc) { usage.insert(.shaderRead) }
    if desc.usage.contains(.storage) { usage.formUnion([.shaderWrite, .shaderRead]) }
    if desc.usage.contains(.renderTarget) { usage.insert(.renderTarget) }
    if usage.isEmpty { usage = .shaderRead }
    d.usage = usage
    let tex = device.makeTexture(descriptor: d)!
    tex.label = desc.label
    return GpuTexture(desc: desc, mtl: tex)
  }

  func createBuffer(_ desc: BufferDesc) -> GpuBuffer {
    // Metal rejects zero-length buffers; WebGPU allows them.
    let b = device.makeBuffer(length: max(desc.size, 16), options: .storageModeShared)!
    b.label = desc.label
    return GpuBuffer(label: desc.label, size: desc.size, mtl: b)
  }

  func createSampler(label: String, filter: SamplerFilter) -> GpuSampler {
    let d = MTLSamplerDescriptor()
    let f: MTLSamplerMinMagFilter = filter == .linear ? .linear : .nearest
    d.minFilter = f
    d.magFilter = f
    d.sAddressMode = .clampToEdge
    d.tAddressMode = .clampToEdge
    d.label = label
    return GpuSampler(label: label, mtl: device.makeSamplerState(descriptor: d)!)
  }

  /* ------------------------------------------------------------ uploads */

  private func uploadEncoder() -> MTLBlitCommandEncoder {
    if let e = uploadBlit { return e }
    let cb = queue.makeCommandBuffer()!
    cb.label = "uploads"
    let e = cb.makeBlitCommandEncoder()!
    uploadCB = cb
    uploadBlit = e
    return e
  }

  /** Commits pending uploads so they run before whatever is committed next. */
  func flushUploads() {
    guard let cb = uploadCB else { return }
    uploadBlit?.endEncoding()
    let chunks = staging.retire()
    cb.addCompletedHandler { [staging] _ in staging.recycle(chunks) }
    cb.commit()
    uploadCB = nil
    uploadBlit = nil
  }

  func writeBuffer(_ buffer: GpuBuffer, _ offset: Int, _ bytes: UnsafeRawBufferPointer) {
    guard bytes.count > 0 else { return }
    let (src, srcOff) = staging.alloc(bytes)
    uploadEncoder().copy(
      from: src, sourceOffset: srcOff, to: buffer.mtl, destinationOffset: offset, size: bytes.count)
  }

  func writeBuffer<T>(_ buffer: GpuBuffer, _ offset: Int, _ array: [T]) {
    array.withUnsafeBytes { writeBuffer(buffer, offset, $0) }
  }

  func writeBuffer<T>(_ buffer: GpuBuffer, _ offset: Int, _ slice: ArraySlice<T>) {
    slice.withUnsafeBytes { writeBuffer(buffer, offset, $0) }
  }

  func writeTexture(
    _ texture: GpuTexture, _ x: Int, _ y: Int, _ width: Int, _ height: Int,
    _ bytes: UnsafeRawBufferPointer, bytesPerRow: Int, layer: Int = 0
  ) {
    guard width > 0, height > 0 else { return }
    let (src, srcOff) = staging.alloc(bytes)
    uploadEncoder().copy(
      from: src, sourceOffset: srcOff, sourceBytesPerRow: bytesPerRow,
      sourceBytesPerImage: bytesPerRow * height, sourceSize: MTLSize(width: width, height: height, depth: 1),
      to: texture.mtl, destinationSlice: layer, destinationLevel: 0,
      destinationOrigin: MTLOrigin(x: x, y: y, z: 0))
  }

  func writeTexture<T>(
    _ texture: GpuTexture, _ x: Int, _ y: Int, _ width: Int, _ height: Int, _ data: [T],
    bytesPerRow: Int, layer: Int = 0
  ) {
    data.withUnsafeBytes {
      writeTexture(texture, x, y, width, height, $0, bytesPerRow: bytesPerRow, layer: layer)
    }
  }

  /** Zero-fills a region without staging any bytes from the CPU. */
  func clearTexture(_ texture: GpuTexture, _ x: Int, _ y: Int, _ width: Int, _ height: Int, layer: Int = 0) {
    let bpr = width * texture.format.bytesPerPixel
    let src = staging.zeros(bpr * height)
    uploadEncoder().copy(
      from: src, sourceOffset: 0, sourceBytesPerRow: bpr, sourceBytesPerImage: bpr * height,
      sourceSize: MTLSize(width: width, height: height, depth: 1), to: texture.mtl,
      destinationSlice: layer, destinationLevel: 0, destinationOrigin: MTLOrigin(x: x, y: y, z: 0))
  }

  /* ------------------------------------------------------------ pipelines */

  func createComputePipeline(_ desc: ComputePipelineDesc) -> ComputePipeline {
    guard let entry = shaderTable[desc.shader] else {
      fatalError("Unknown shader entry \(desc.shader) — run packages/tools/emit-msl.mjs")
    }
    if let state = computeCache[desc.shader] {
      return ComputePipeline(label: desc.label, state: state, entry: entry)
    }
    let fn = library.makeFunction(name: entry.function)!
    fn.label = desc.label
    let state: MTLComputePipelineState
    do {
      state = try device.makeComputePipelineState(function: fn)
    } catch {
      diagnostics.push(.shaderError, "\(desc.label): \(error)")
      fatalError("Compute pipeline \(desc.label) failed: \(error)")
    }
    computeCache[desc.shader] = state
    return ComputePipeline(label: desc.label, state: state, entry: entry)
  }

  func createRenderPipeline(_ desc: RenderPipelineDesc) -> RenderPipeline {
    guard let vs = shaderTable[desc.vertexShader], let fs = shaderTable[desc.fragmentShader] else {
      fatalError("Unknown render entry \(desc.vertexShader)/\(desc.fragmentShader)")
    }
    let d = MTLRenderPipelineDescriptor()
    d.label = desc.label
    d.vertexFunction = library.makeFunction(name: vs.function)
    d.fragmentFunction = library.makeFunction(name: fs.function)
    d.colorAttachments[0].pixelFormat = desc.targetFormat.mtl
    do {
      let state = try device.makeRenderPipelineState(descriptor: d)
      return RenderPipeline(
        label: desc.label, state: state, sizedBuffers: Array(Set(vs.sizedBuffers + fs.sizedBuffers)).sorted())
    } catch {
      diagnostics.push(.shaderError, "\(desc.label): \(error)")
      fatalError("Render pipeline \(desc.label) failed: \(error)")
    }
  }

  func createBindGroup(_ label: String, _ pipeline: ComputePipeline, _ resources: [BindResource]) -> BindGroup {
    makeBindGroup(label, sized: pipeline.entry.sizedBuffers, resources)
  }

  func createBindGroup(_ label: String, _ pipeline: RenderPipeline, _ resources: [BindResource]) -> BindGroup {
    makeBindGroup(label, sized: pipeline.sizedBuffers, resources)
  }

  private func makeBindGroup(_ label: String, sized: [Int], _ resources: [BindResource]) -> BindGroup {
    let bg = BindGroup(label: label)
    var lengths: [Int: Int] = [:]
    for r in resources {
      switch r {
      case let .buffer(binding, buffer, offset, size):
        bg.buffers.append((binding, buffer.mtl, offset))
        lengths[binding] = size ?? (buffer.size - offset)
      case let .texture(binding, texture, layer, array):
        let t = array ? texture.viewAsArray() : (layer.map { texture.view(layer: $0) } ?? texture.view(layer: 0))
        bg.textures.append((binding, t))
      case let .sampler(binding, sampler):
        bg.samplers.append((binding, sampler.mtl))
      }
    }
    bg.sizes = sized.map { UInt32(lengths[$0] ?? 0) }
    return bg
  }

  /* ------------------------------------------------------------ commands */

  func beginCommands(_ label: String, wantTiming: Bool = false) -> CommandRecorder {
    CommandRecorder(backend: self, label: label, wantTiming: wantTiming)
  }

  fileprivate func commit(_ cb: MTLCommandBuffer) {
    flushUploads()
    cb.commit()
    lastSubmitted = cb
  }

  /** Copies `size` bytes out of a buffer once every submitted command has finished. */
  func readBuffer(_ buffer: GpuBuffer, _ size: Int, completion: @escaping ([UInt8]) -> Void) {
    flushUploads()
    let cb = queue.makeCommandBuffer()!
    cb.label = "readback"
    cb.addCompletedHandler { _ in
      let bytes = [UInt8](UnsafeRawBufferPointer(start: buffer.mtl.contents(), count: size))
      DispatchQueue.main.async { completion(bytes) }
    }
    cb.commit()
  }

  func readBuffer(_ buffer: GpuBuffer, _ size: Int) async -> [UInt8] {
    await withCheckedContinuation { cont in readBuffer(buffer, size) { cont.resume(returning: $0) } }
  }

  /** Blocks until all submitted work is done (saves, tests). */
  func waitIdle() {
    flushUploads()
    let cb = queue.makeCommandBuffer()!
    cb.commit()
    cb.waitUntilCompleted()
  }

  func onLost(_ cb: @escaping (String) -> Void) { lostHandlers.append(cb) }

  /**
   * Called on a Metal completion thread: the diagnostics and the lost handlers belong to the main thread.
   * `notPermitted` is what iOS answers to GPU work submitted while the app is in the background — the device is
   * fine, that one batch just didn't run — so only an internal error counts as losing the device.
   */
  fileprivate func reportError(_ cb: MTLCommandBuffer) {
    guard let err = cb.error else { return }
    let message = "\(cb.label ?? "commands"): \(err.localizedDescription)"
    let lost = (err as NSError).code == MTLCommandBufferError.Code.internal.rawValue
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.diagnostics.push(.error, message)
      if lost { for h in self.lostHandlers { h(message) } }
    }
  }

  func destroy() { lostHandlers.removeAll() }
}

/** Records passes into one Metal command buffer, like a WebGPU command encoder. */
final class CommandRecorder {
  private unowned let backend: MetalBackend
  private let cb: MTLCommandBuffer
  private var blit: MTLBlitCommandEncoder?
  private var drawable: CAMetalDrawable?
  private let wantTiming: Bool

  fileprivate init(backend: MetalBackend, label: String, wantTiming: Bool) {
    self.backend = backend
    self.wantTiming = wantTiming
    cb = backend.queue.makeCommandBuffer()!
    cb.label = label
  }

  private func endBlit() {
    blit?.endEncoding()
    blit = nil
  }

  private func blitEncoder() -> MTLBlitCommandEncoder {
    if let b = blit { return b }
    let b = cb.makeBlitCommandEncoder()!
    blit = b
    return b
  }

  /** One compute pass per call, as on the web: Metal orders the passes and their texture hazards. */
  func compute(
    _ pipeline: ComputePipeline, _ bindGroup: BindGroup, _ x: Int, _ y: Int = 1, _ z: Int = 1,
    timingLabel: String? = nil
  ) {
    guard x > 0, y > 0, z > 0 else { return }
    endBlit()
    let e = cb.makeComputeCommandEncoder()!
    e.label = timingLabel ?? pipeline.label
    e.setComputePipelineState(pipeline.state)
    for b in bindGroup.buffers { e.setBuffer(b.buffer, offset: b.offset, index: b.slot) }
    for t in bindGroup.textures { e.setTexture(t.texture, index: t.slot) }
    for s in bindGroup.samplers { e.setSamplerState(s.sampler, index: s.slot) }
    if !bindGroup.sizes.isEmpty {
      bindGroup.sizes.withUnsafeBytes {
        e.setBytes($0.baseAddress!, length: max($0.count, 16), index: shaderSizesSlot)
      }
    }
    let wg = pipeline.entry.workgroup
    e.dispatchThreadgroups(
      MTLSize(width: x, height: y, depth: z),
      threadsPerThreadgroup: MTLSize(width: wg.0, height: wg.1, depth: wg.2))
    e.endEncoding()
  }

  func copyTextureToTexture(
    _ src: GpuTexture, _ srcX: Int, _ srcY: Int, _ dst: GpuTexture, _ dstX: Int, _ dstY: Int,
    _ width: Int, _ height: Int, srcLayer: Int = 0, dstLayer: Int = 0
  ) {
    guard width > 0, height > 0 else { return }
    blitEncoder().copy(
      from: src.mtl, sourceSlice: srcLayer, sourceLevel: 0, sourceOrigin: MTLOrigin(x: srcX, y: srcY, z: 0),
      sourceSize: MTLSize(width: width, height: height, depth: 1), to: dst.mtl, destinationSlice: dstLayer,
      destinationLevel: 0, destinationOrigin: MTLOrigin(x: dstX, y: dstY, z: 0))
  }

  func copyTextureToBuffer(
    _ src: GpuTexture, _ x: Int, _ y: Int, _ width: Int, _ height: Int, _ dst: GpuBuffer,
    _ dstOffset: Int, bytesPerRow: Int, layer: Int = 0
  ) {
    guard width > 0, height > 0 else { return }
    blitEncoder().copy(
      from: src.mtl, sourceSlice: layer, sourceLevel: 0, sourceOrigin: MTLOrigin(x: x, y: y, z: 0),
      sourceSize: MTLSize(width: width, height: height, depth: 1), to: dst.mtl,
      destinationOffset: dstOffset, destinationBytesPerRow: bytesPerRow,
      destinationBytesPerImage: bytesPerRow * height)
  }

  func copyBufferToBuffer(_ src: GpuBuffer, _ srcOffset: Int, _ dst: GpuBuffer, _ dstOffset: Int, _ size: Int) {
    guard size > 0 else { return }
    blitEncoder().copy(from: src.mtl, sourceOffset: srcOffset, to: dst.mtl, destinationOffset: dstOffset, size: size)
  }

  func render(
    _ target: RenderTarget, _ pipeline: RenderPipeline, _ bindGroup: BindGroup, vertexCount: Int,
    clearColor: (Double, Double, Double, Double)? = nil, timingLabel: String? = nil
  ) {
    endBlit()
    let tex: MTLTexture
    switch target {
    case .surface:
      if drawable == nil { drawable = backend.currentDrawable?() }
      guard let d = drawable else { return }
      tex = d.texture
    case .texture(let t):
      tex = t.mtl
    }
    let pass = MTLRenderPassDescriptor()
    pass.colorAttachments[0].texture = tex
    pass.colorAttachments[0].storeAction = .store
    if let c = clearColor {
      pass.colorAttachments[0].loadAction = .clear
      pass.colorAttachments[0].clearColor = MTLClearColor(red: c.0, green: c.1, blue: c.2, alpha: c.3)
    } else {
      pass.colorAttachments[0].loadAction = .load
    }
    let e = cb.makeRenderCommandEncoder(descriptor: pass)!
    e.label = timingLabel ?? pipeline.label
    e.setRenderPipelineState(pipeline.state)
    for b in bindGroup.buffers {
      e.setVertexBuffer(b.buffer, offset: b.offset, index: b.slot)
      e.setFragmentBuffer(b.buffer, offset: b.offset, index: b.slot)
    }
    for t in bindGroup.textures {
      e.setVertexTexture(t.texture, index: t.slot)
      e.setFragmentTexture(t.texture, index: t.slot)
    }
    for s in bindGroup.samplers {
      e.setVertexSamplerState(s.sampler, index: s.slot)
      e.setFragmentSamplerState(s.sampler, index: s.slot)
    }
    e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: vertexCount)
    e.endEncoding()
  }

  /** Submits and resumes once the GPU has finished the work. */
  @discardableResult
  func submitAndWait() async -> [String: Double]? {
    await withCheckedContinuation { cont in submit { cont.resume(returning: $0) } }
  }

  /** Submits and resumes once the GPU has finished; false when the work failed (its results are not valid). */
  func submitAndCheck() async -> Bool {
    endBlit()
    if let d = drawable { cb.present(d) }
    return await withCheckedContinuation { cont in
      cb.addCompletedHandler { [weak backend] cb in
        backend?.reportError(cb)
        let ok = cb.error == nil
        DispatchQueue.main.async { cont.resume(returning: ok) }
      }
      backend.commit(cb)
    }
  }

  /** True when this recorder rendered into the view's drawable. */
  var presentsDrawable: Bool { drawable != nil }

  /**
   * Submits the recorded work. `completion` (on the main queue) receives the
   * whole command buffer's GPU time under "total" when timing was requested.
   */
  func submit(completion: (([String: Double]?) -> Void)? = nil) {
    endBlit()
    if let d = drawable { cb.present(d) }
    let wantTiming = self.wantTiming
    cb.addCompletedHandler { [weak backend] cb in
      backend?.reportError(cb)
      guard let completion else { return }
      let timings: [String: Double]? =
        wantTiming && cb.gpuEndTime > cb.gpuStartTime ? ["total": (cb.gpuEndTime - cb.gpuStartTime) * 1000] : nil
      DispatchQueue.main.async { completion(timings) }
    }
    backend.commit(cb)
  }
}

/**
 * Shared-memory staging for uploads: 4 MB chunks bump-allocated, retired with
 * the upload command buffer that reads them and recycled when it completes.
 */
final class StagingPool: @unchecked Sendable {
  private let device: MTLDevice
  private let chunkSize = 4 << 20
  private var free: [MTLBuffer] = []
  private var active: [MTLBuffer] = []
  private var current: MTLBuffer?
  private var cursor = 0
  private var zeroBuffer: MTLBuffer?
  private let lock = NSLock()

  init(device: MTLDevice) { self.device = device }

  func alloc(_ bytes: UnsafeRawBufferPointer) -> (MTLBuffer, Int) {
    let n = bytes.count
    let aligned = (n + 255) & ~255
    if aligned > chunkSize {
      let b = device.makeBuffer(bytes: bytes.baseAddress!, length: n, options: .storageModeShared)!
      active.append(b)
      return (b, 0)
    }
    if current == nil || cursor + aligned > chunkSize {
      lock.lock()
      let b = free.popLast() ?? device.makeBuffer(length: chunkSize, options: .storageModeShared)!
      lock.unlock()
      active.append(b)
      current = b
      cursor = 0
    }
    let b = current!
    memcpy(b.contents() + cursor, bytes.baseAddress!, n)
    let off = cursor
    cursor += aligned
    return (b, off)
  }

  /** A shared buffer of at least `size` zero bytes (never written after creation). */
  func zeros(_ size: Int) -> MTLBuffer {
    if let z = zeroBuffer, z.length >= size { return z }
    let z = device.makeBuffer(length: max(size, 1 << 20), options: .storageModeShared)!
    zeroBuffer = z
    return z
  }

  /** Hands the chunks used so far to the upload command buffer that reads them. */
  func retire() -> [MTLBuffer] {
    let out = active
    active = []
    current = nil
    cursor = 0
    return out
  }

  func recycle(_ chunks: [MTLBuffer]) {
    lock.lock()
    for c in chunks where c.length == chunkSize && free.count < 8 { free.append(c) }
    lock.unlock()
  }
}

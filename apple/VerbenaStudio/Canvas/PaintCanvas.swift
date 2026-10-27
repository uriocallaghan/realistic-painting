/**
 * The painting surface: a CAMetalLayer-backed view that drives `engine.frame`
 * from the display link (the web's requestAnimationFrame loop in Studio.tsx)
 * and feeds UIKit / AppKit input to a `PointerCapture`.
 *
 * Studio owns the `PointerCapture` (it builds it with its callbacks, exactly
 * as Studio.tsx does) and hands it to the canvas:
 *
 *     PaintCanvas(engine: engine, capture: capture) { w, h, prevW, prevH, dpr in
 *       // first call: fit; later calls: keep the canvas centre (Studio.tsx resize())
 *     }
 */
import Metal
import QuartzCore
import SwiftUI

struct PaintCanvas {
  /** Studio.tsx `DPR_CAP`: the drawable never exceeds 2 px per point (3× iPhones render at 2×). */
  static let DPR_CAP: Double = 2

  let engine: Engine
  let capture: PointerCapture
  /**
   * The drawable changed size (device px), after `engine.resizeSurface` and
   * `capture.dpr` were updated. `prevWidth`/`prevHeight` are 0 on the first call.
   */
  var onResize: ((_ width: Int, _ height: Int, _ prevWidth: Int, _ prevHeight: Int, _ dpr: Double) -> Void)? = nil
}

#if os(iOS)
  import UIKit

  extension PaintCanvas: UIViewRepresentable {
    func makeUIView(context: Context) -> PaintCanvasView {
      let v = PaintCanvasView(engine: engine, capture: capture)
      v.surface.onResize = onResize
      return v
    }

    func updateUIView(_ v: PaintCanvasView, context: Context) {
      v.surface.onResize = onResize
      if v.surface.engine !== engine { v.surface.engine = engine }
      if v.capture !== capture { v.capture = capture }
    }

    static func dismantleUIView(_ v: PaintCanvasView, coordinator: ()) {
      v.stop()
    }
  }
#elseif os(macOS)
  import AppKit

  extension PaintCanvas: NSViewRepresentable {
    func makeNSView(context: Context) -> PaintCanvasView {
      let v = PaintCanvasView(engine: engine, capture: capture)
      v.surface.onResize = onResize
      return v
    }

    func updateNSView(_ v: PaintCanvasView, context: Context) {
      v.surface.onResize = onResize
      if v.surface.engine !== engine { v.surface.engine = engine }
      if v.capture !== capture { v.capture = capture }
    }

    static func dismantleNSView(_ v: PaintCanvasView, coordinator: ()) {
      v.stop()
    }
  }
#endif

/**
 * What both platform views share: the Metal layer, the drawable size and the
 * per-frame tick. The drawable is fetched lazily: `engine.frame` only asks for
 * one (through `backend.currentDrawable`) when it actually renders.
 */
@MainActor
final class CanvasSurface {
  private(set) var layer: CAMetalLayer
  var engine: Engine {
    didSet { attach() }
  }
  weak var capture: PointerCapture?
  var onResize: ((Int, Int, Int, Int, Double) -> Void)?
  private(set) var pixelWidth = 0
  private(set) var pixelHeight = 0
  private(set) var dpr: Double = 1

  init(layer: CAMetalLayer, engine: Engine, capture: PointerCapture?) {
    self.layer = layer
    self.engine = engine
    self.capture = capture
    rebind(layer: layer)
  }

  /** Adopt the view's own backing layer (UIKit creates it inside `super.init`). */
  func rebind(layer: CAMetalLayer) {
    self.layer = layer
    layer.pixelFormat = .bgra8Unorm
    layer.framebufferOnly = true
    layer.isOpaque = true
    layer.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
    layer.maximumDrawableCount = 3
    layer.presentsWithTransaction = false
    layer.needsDisplayOnBoundsChange = false
    if pixelWidth > 0 {
      layer.contentsScale = CGFloat(dpr)
      layer.drawableSize = CGSize(width: pixelWidth, height: pixelHeight)
    }
    attach()
  }

  private func attach() {
    layer.device = engine.backend.device
    engine.backend.currentDrawable = { [weak layer] in layer?.nextDrawable() }
    if pixelWidth > 0 { engine.resizeSurface(pixelWidth, pixelHeight) }
  }

  /** Studio.tsx `resize()`: size the drawable to the view at min(DPR_CAP, native scale). */
  func layout(points size: CGSize, nativeScale: Double) {
    // Before the view has its size: fitting the painting to a 1×1 surface would leave it tiny.
    guard size.width > 0, size.height > 0 else { return }
    let dpr = min(PaintCanvas.DPR_CAP, nativeScale > 0 ? nativeScale : 1)
    let w = max(1, Int((Double(size.width) * dpr).rounded()))
    let h = max(1, Int((Double(size.height) * dpr).rounded()))
    capture?.dpr = dpr
    capture?.viewWidth = Double(size.width)
    capture?.viewHeight = Double(size.height)
    if w == pixelWidth && h == pixelHeight && dpr == self.dpr { return }
    let prevW = pixelWidth
    let prevH = pixelHeight
    pixelWidth = w
    pixelHeight = h
    self.dpr = dpr
    layer.contentsScale = CGFloat(dpr)
    layer.drawableSize = CGSize(width: w, height: h)
    engine.resizeSurface(w, h)
    onResize?(w, h, prevW, prevH, dpr)
  }

  /** One display frame: the capture's glides / flings, then the engine. */
  func tick(_ nowMs: Double) {
    capture?.frame(nowMs)
    engine.frame(nowMs)
  }
}

/** CADisplayLink retains its target; this breaks the cycle with the view. */
final class DisplayLinkProxy: NSObject {
  weak var target: AnyObject?
  let fire: (AnyObject, CADisplayLink) -> Void

  init(_ target: AnyObject, _ fire: @escaping (AnyObject, CADisplayLink) -> Void) {
    self.target = target
    self.fire = fire
  }

  @objc func tick(_ link: CADisplayLink) {
    guard let t = target else {
      link.invalidate()
      return
    }
    fire(t, link)
  }
}

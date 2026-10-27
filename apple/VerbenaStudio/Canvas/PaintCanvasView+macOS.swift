#if os(macOS)
  /**
   * Mac painting surface. AppKit events become Pointer Events / wheel events
   * for `PointerCapture`, the way Chromium on macOS builds them:
   *
   * - Mouse drag paints (pointerType mouse → `mousePressure`); right / middle
   *   drag navigates. Tablet events (`subtype == .tabletPoint`, e.g. Wacom)
   *   are pens: `pressure`, `tilt` × 90 → tiltX / tiltY, `rotation` (Art Pen
   *   barrel) → roll.
   * - `mouseMoved` / `mouseExited` → hover for the brush cursor.
   * - `scrollWheel` → `handleWheel` (two-finger scroll pans, ⌘ / ctrl zooms,
   *   ⌥ rotates); `magnify` → `onGesture*` (Safari's pinch, 1:1);
   *   `rotate` → `onRotateGesture`.
   */
  import AppKit

  @MainActor
  final class PaintCanvasView: NSView {
    let surface: CanvasSurface
    var capture: PointerCapture {
      didSet {
        surface.capture = capture
        needsLayout = true
      }
    }

    private var link: CADisplayLink?
    private var tracking: NSTrackingArea?
    private var magnifyScale: Double = 1
    private var coalescingWas = true
    private var observers: [NSObjectProtocol] = []
    private static let MOUSE_ID = 1

    init(engine: Engine, capture: PointerCapture) {
      self.capture = capture
      surface = CanvasSurface(layer: CAMetalLayer(), engine: engine, capture: capture)
      super.init(frame: .zero)
      wantsLayer = true
      layerContentsRedrawPolicy = .never
      if let l = layer as? CAMetalLayer { surface.rebind(layer: l) }
      let nc = NotificationCenter.default
      observers.append(
        nc.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) {
          [weak self] _ in
          MainActor.assumeIsolated {
            self?.capture.reset()
            self?.endDrag()
          }
        })
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func makeBackingLayer() -> CALayer {
      let l = CAMetalLayer()
      return l
    }

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override var isOpaque: Bool { true }

    func stop() {
      endDrag()
      link?.invalidate()
      link = nil
      for o in observers { NotificationCenter.default.removeObserver(o) }
      observers.removeAll()
      capture.destroy()
    }

    // MARK: - surface + display link

    override func layout() {
      super.layout()
      relayout()
    }

    override func setFrameSize(_ newSize: NSSize) {
      super.setFrameSize(newSize)
      relayout()
    }

    override func viewDidChangeBackingProperties() {
      super.viewDidChangeBackingProperties()
      relayout()
    }

    private func relayout() {
      let scale = Double(window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2)
      surface.layout(points: bounds.size, nativeScale: scale)
    }

    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      link?.invalidate()
      link = nil
      guard window != nil else { return }
      let proxy = DisplayLinkProxy(self) { target, link in
        MainActor.assumeIsolated {
          (target as? PaintCanvasView)?.surface.tick(link.timestamp * 1000)
        }
      }
      // NSView's display link follows the view's screen (ProMotion: up to 120 Hz).
      let l = displayLink(target: proxy, selector: #selector(DisplayLinkProxy.tick(_:)))
      l.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
      l.add(to: .main, forMode: .common)
      link = l
      relayout()
    }

    override func updateTrackingAreas() {
      super.updateTrackingAreas()
      if let t = tracking { removeTrackingArea(t) }
      let t = NSTrackingArea(
        rect: .zero,
        options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
        owner: self, userInfo: nil)
      addTrackingArea(t)
      tracking = t
    }

    // MARK: - mouse / tablet → pointer events

    private func pointerEvent(_ ev: NSEvent, button: Int, buttons: Int) -> PointerEvent {
      let p = convert(ev.locationInWindow, from: nil)
      let isPen = Self.isTablet(ev)
      var e = PointerEvent(
        pointerId: Self.MOUSE_ID, pointerType: isPen ? .pen : .mouse, clientX: Double(p.x),
        clientY: Double(p.y), timeStamp: ev.timestamp * 1000)
      e.button = button
      e.buttons = buttons
      e.altKey = ev.modifierFlags.contains(.option)
      if isPen {
        e.pressure = buttons != 0 ? Double(ev.pressure) : 0
        // Chromium: tilt is −1 … 1 per axis (+y towards the bottom of the screen).
        e.tiltX = Double(ev.tilt.x) * 90
        e.tiltY = Double(ev.tilt.y) * 90
        e.rollAngle = Double(ev.rotation) * .pi / 180
      } else {
        e.pressure = buttons != 0 ? 0.5 : 0
      }
      return e
    }

    /** `subtype` raises on non-mouse events (mouseExited is a tracking event). */
    private static func isTablet(_ ev: NSEvent) -> Bool {
      switch ev.type {
      case .leftMouseDown, .leftMouseUp, .leftMouseDragged, .rightMouseDown, .rightMouseUp,
        .rightMouseDragged, .otherMouseDown, .otherMouseUp, .otherMouseDragged, .mouseMoved:
        return ev.subtype == .tabletPoint
      default:
        return false
      }
    }

    private var dragging = false

    private func beginDrag() {
      // Every tablet / mouse sample, not one per display frame (the coalesced events of the web). Saved once:
      // a second mouseDown without its mouseUp must not record "off" as the app's setting.
      if dragging { return }
      dragging = true
      coalescingWas = NSEvent.isMouseCoalescingEnabled
      NSEvent.isMouseCoalescingEnabled = false
    }

    private func endDrag() {
      if !dragging { return }
      dragging = false
      NSEvent.isMouseCoalescingEnabled = coalescingWas
    }

    override func mouseDown(with ev: NSEvent) {
      window?.makeFirstResponder(self)
      beginDrag()
      capture.onDown(pointerEvent(ev, button: 0, buttons: 1))
    }

    override func mouseDragged(with ev: NSEvent) {
      capture.onMove(pointerEvent(ev, button: 0, buttons: 1))
    }

    override func mouseUp(with ev: NSEvent) {
      capture.onUp(pointerEvent(ev, button: 0, buttons: 0))
      endDrag()
    }

    override func rightMouseDown(with ev: NSEvent) {
      capture.onDown(pointerEvent(ev, button: 2, buttons: 2))
    }

    override func rightMouseDragged(with ev: NSEvent) {
      capture.onMove(pointerEvent(ev, button: 2, buttons: 2))
    }

    override func rightMouseUp(with ev: NSEvent) {
      capture.onUp(pointerEvent(ev, button: 2, buttons: 0))
    }

    override func otherMouseDown(with ev: NSEvent) {
      capture.onDown(pointerEvent(ev, button: 1, buttons: 4))
    }

    override func otherMouseDragged(with ev: NSEvent) {
      capture.onMove(pointerEvent(ev, button: 1, buttons: 4))
    }

    override func otherMouseUp(with ev: NSEvent) {
      capture.onUp(pointerEvent(ev, button: 1, buttons: 0))
    }

    override func mouseMoved(with ev: NSEvent) {
      capture.onMove(pointerEvent(ev, button: -1, buttons: 0))
    }

    override func mouseExited(with ev: NSEvent) {
      // A stroke dragged past the view's edge carries on (the web captures the pointer): only hide the ring.
      if NSEvent.pressedMouseButtons != 0 {
        capture.cb.onHover?(0, 0, false)
        return
      }
      capture.onLeave(pointerEvent(ev, button: -1, buttons: 0))
    }

    // MARK: - wheel, pinch, rotate

    override func scrollWheel(with ev: NSEvent) {
      let p = convert(ev.locationInWindow, from: nil)
      let precise = ev.hasPreciseScrollingDeltas
      // Chromium: precise deltas are pixels; a notched wheel is 40 px a tick.
      let k: Double = precise ? 1 : 40
      let m = ev.modifierFlags
      capture.handleWheel(
        WheelEvent(
          deltaX: -Double(ev.scrollingDeltaX) * k, deltaY: -Double(ev.scrollingDeltaY) * k,
          clientX: Double(p.x), clientY: Double(p.y),
          ctrlKey: m.contains(.control), metaKey: m.contains(.command), altKey: m.contains(.option),
          shiftKey: m.contains(.shift), notched: !precise))
    }

    override func magnify(with ev: NSEvent) {
      switch ev.phase {
      case .began:
        let p = convert(ev.locationInWindow, from: nil)
        magnifyScale = 1
        capture.onGestureStart(clientX: Double(p.x), clientY: Double(p.y))
        fallthrough
      case .changed:
        magnifyScale *= 1 + Double(ev.magnification)
        capture.onGestureChange(scale: magnifyScale)
      case .ended, .cancelled:
        capture.onGestureEnd()
      default:
        break
      }
    }

    override func rotate(with ev: NSEvent) {
      let p = convert(ev.locationInWindow, from: nil)
      // AppKit: degrees, counter-clockwise; the view's rotation turns clockwise on screen.
      capture.onRotateGesture(
        radians: -Double(ev.rotation) * .pi / 180, clientX: Double(p.x), clientY: Double(p.y))
    }
  }
#endif

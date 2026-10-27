#if os(iOS)
  /**
   * iPhone / iPad painting surface. UIKit touches become Pointer Events for
   * `PointerCapture`:
   *
   * - `.pencil` → pen: `force / maximumPossibleForce` → pressure (WebKit's
   *   mapping), `altitudeAngle` / `azimuthAngle(in:)` → altitude / azimuth
   *   (same convention as Pointer Events) and tiltX / tiltY (the spec's
   *   conversion, which Safari reports), `rollAngle` (Apple Pencil Pro) → roll.
   *   Every `coalescedTouches` sample is painted (240 Hz); `predictedTouches`
   *   only reach `onPredict` for the brush cursor.
   * - `.direct` → touch (fingers), contact width `2·majorRadius`.
   * - `.indirectPointer` → mouse (iPad trackpad / mouse), buttons from `buttonMask`.
   * - Pencil hover → `onHover` (+ `onPencilHover` with height and angles);
   *   trackpad / mouse hover → `onHover`.
   * - Trackpad scroll → `handleWheel`, trackpad pinch → `onGesture*`,
   *   trackpad rotate → `onRotateGesture`.
   * - `UIPencilInteraction` double tap / squeeze → `onPencilTap` / `onPencilSqueeze`.
   */
  import UIKit

  @MainActor
  final class PaintCanvasView: UIView, UIPencilInteractionDelegate, UIGestureRecognizerDelegate {
    override class var layerClass: AnyClass { CAMetalLayer.self }

    let surface: CanvasSurface
    var capture: PointerCapture {
      didSet {
        surface.capture = capture
        setNeedsLayout()
      }
    }

    private var link: CADisplayLink?
    /** Reused for every move: no allocation per event once warm. */
    private var coalescedBuf: [PointerEvent] = []
    private var lastScroll: CGPoint = .zero
    private var lastRotation: CGFloat = 0
    private var observers: [NSObjectProtocol] = []

    /** Ids for the hovering pencil / pointer (never a touch's id). */
    private static let PEN_HOVER_ID = -2
    private static let POINTER_HOVER_ID = -3

    init(engine: Engine, capture: PointerCapture) {
      self.capture = capture
      // `layer` is the CAMetalLayer of `layerClass`; it exists before super.init returns,
      // so build the surface with a temporary layer and rebind immediately.
      surface = CanvasSurface(layer: CAMetalLayer(), engine: engine, capture: capture)
      super.init(frame: .zero)
      surface.rebind(layer: layer as! CAMetalLayer)
      isMultipleTouchEnabled = true
      isOpaque = true
      backgroundColor = .black
      coalescedBuf.reserveCapacity(16)
      installRecognizers()
      let pencil = UIPencilInteraction()
      pencil.delegate = self
      addInteraction(pencil)
      // A touch that never reports its end (app switch, system gesture) must not
      // leave the surface thinking a finger is still down.
      let nc = NotificationCenter.default
      for name in [UIApplication.willResignActiveNotification, UIApplication.didEnterBackgroundNotification] {
        observers.append(
          nc.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.capture.reset() }
          })
      }
      registerForTraitChanges([UITraitDisplayScale.self]) { (v: PaintCanvasView, _: UITraitCollection) in
        v.setNeedsLayout()
      }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func stop() {
      link?.invalidate()
      link = nil
      for o in observers { NotificationCenter.default.removeObserver(o) }
      observers.removeAll()
      capture.destroy()
    }

    // MARK: - surface + display link

    override func layoutSubviews() {
      super.layoutSubviews()
      let scale = Double(window?.screen.nativeScale ?? traitCollection.displayScale)
      surface.layout(points: bounds.size, nativeScale: scale)
    }

    override func didMoveToWindow() {
      super.didMoveToWindow()
      if window != nil {
        startLink()
        setNeedsLayout()
      } else {
        link?.invalidate()
        link = nil
      }
    }

    private func startLink() {
      guard link == nil else { return }
      let proxy = DisplayLinkProxy(self) { target, link in
        MainActor.assumeIsolated {
          (target as? PaintCanvasView)?.surface.tick(link.timestamp * 1000)
        }
      }
      let l = CADisplayLink(target: proxy, selector: #selector(DisplayLinkProxy.tick(_:)))
      // ProMotion: as fast as the display goes (120 Hz on iPad Pro / Pro iPhones;
      // iPhone also needs CADisableMinimumFrameDurationOnPhone in Info.plist).
      let maxRate = Float(window?.screen.maximumFramesPerSecond ?? 120)
      l.preferredFrameRateRange = CAFrameRateRange(minimum: min(60, maxRate), maximum: maxRate, preferred: maxRate)
      l.add(to: .main, forMode: .common)
      link = l
    }

    // MARK: - touches → pointer events

    @inline(__always) private static func pointerId(_ t: UITouch) -> Int {
      Int(bitPattern: UInt(bitPattern: ObjectIdentifier(t).hashValue))
    }

    private static func buttons(_ mask: UIEvent.ButtonMask) -> Int {
      var b = 0
      if mask.contains(.primary) { b |= 1 }
      if mask.contains(.secondary) { b |= 2 }
      if mask.contains(.button(3)) { b |= 4 }
      return b
    }

    /** Pointer Events tiltX/tiltY (degrees) from altitude / azimuth (radians), per the spec. */
    static func tilt(altitude: Double, azimuth: Double) -> (Double, Double) {
      let rad2deg = 180 / Double.pi
      if altitude == 0 {
        // Lying flat: ±90° along whichever axis the azimuth points.
        let c = cos(azimuth)
        let s = sin(azimuth)
        let tx = abs(c) < 1e-9 ? 0 : (c > 0 ? 90.0 : -90.0)
        let ty = abs(s) < 1e-9 ? 0 : (s > 0 ? 90.0 : -90.0)
        return (tx, ty)
      }
      let t = tan(altitude)
      return (atan(cos(azimuth) / t) * rad2deg, atan(sin(azimuth) / t) * rad2deg)
    }

    /** One UITouch (or a coalesced / predicted copy of it) as a Pointer Event; nil for touch types we ignore. */
    private func pointerEvent(_ t: UITouch, _ event: UIEvent?, id: Int, cancelled: Bool = false) -> PointerEvent? {
      let type: PointerType
      switch t.type {
      case .pencil: type = .pen
      case .direct: type = .touch
      case .indirectPointer: type = .mouse
      default: return nil
      }
      let p = type == .pen ? t.preciseLocation(in: self) : t.location(in: self)
      var e = PointerEvent(
        pointerId: id, pointerType: type, clientX: Double(p.x), clientY: Double(p.y),
        timeStamp: t.timestamp * 1000)
      e.cancelled = cancelled
      let ended = t.phase == .ended || t.phase == .cancelled
      switch type {
      case .pen:
        let maxF = Double(t.maximumPossibleForce)
        e.pressure = ended ? 0 : (maxF > 0 ? Double(t.force) / maxF : 0.5)
        let alt = Double(t.altitudeAngle)
        let az = Double(t.azimuthAngle(in: self))
        e.altitudeAngle = alt
        e.azimuthAngle = az
        (e.tiltX, e.tiltY) = Self.tilt(altitude: alt, azimuth: az)
        e.rollAngle = Double(t.rollAngle)
        e.buttons = ended ? 0 : 1
        e.width = 1
        e.height = 1
      case .touch:
        // Fingers report no force: Pointer Events give 0.5 while down, which the capture maps to 0.6.
        e.pressure = ended ? 0 : 0.5
        e.width = Double(t.majorRadius) * 2
        e.height = e.width
        e.buttons = ended ? 0 : 1
      case .mouse:
        let mask = event?.buttonMask ?? .primary
        e.buttons = ended ? 0 : Self.buttons(mask)
        e.button = mask.contains(.secondary) ? 2 : mask.contains(.button(3)) ? 1 : 0
        e.pressure = e.buttons != 0 ? 0.5 : 0
      }
      e.altKey = event?.modifierFlags.contains(.alternate) ?? false
      return e
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
      for t in touches {
        guard let e = pointerEvent(t, event, id: Self.pointerId(t)) else { continue }
        capture.onDown(e)
      }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
      for t in touches {
        let id = Self.pointerId(t)
        guard let e = pointerEvent(t, event, id: id) else { continue }
        coalescedBuf.removeAll(keepingCapacity: true)
        if let cs = event?.coalescedTouches(for: t) {
          for c in cs {
            if let ce = pointerEvent(c, event, id: id) { coalescedBuf.append(ce) }
          }
        }
        capture.onMove(e, coalescedBuf)
        if e.pointerType != .touch, let pt = event?.predictedTouches(for: t)?.last,
          let pe = pointerEvent(pt, event, id: id)
        {
          capture.onPredicted(pe)
        }
      }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
      for t in touches {
        guard let e = pointerEvent(t, event, id: Self.pointerId(t)) else { continue }
        capture.onUp(e)
      }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
      for t in touches {
        guard let e = pointerEvent(t, event, id: Self.pointerId(t), cancelled: true) else { continue }
        capture.onUp(e)
      }
    }

    // MARK: - hover, trackpad scroll / pinch / rotate

    private func installRecognizers() {
      let penHover = UIHoverGestureRecognizer(target: self, action: #selector(penHover(_:)))
      penHover.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
      penHover.cancelsTouchesInView = false
      addGestureRecognizer(penHover)

      let pointerHover = UIHoverGestureRecognizer(target: self, action: #selector(pointerHover(_:)))
      pointerHover.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.indirectPointer.rawValue)]
      pointerHover.cancelsTouchesInView = false
      addGestureRecognizer(pointerHover)

      // Two-finger trackpad / mouse-wheel scroll only: no touches.
      let scroll = UIPanGestureRecognizer(target: self, action: #selector(scroll(_:)))
      scroll.allowedScrollTypesMask = .all
      scroll.allowedTouchTypes = []
      scroll.cancelsTouchesInView = false
      scroll.delegate = self
      addGestureRecognizer(scroll)

      let indirect = [NSNumber(value: UITouch.TouchType.indirectPointer.rawValue)]
      let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinch(_:)))
      pinch.allowedTouchTypes = indirect
      pinch.cancelsTouchesInView = false
      pinch.delegate = self
      addGestureRecognizer(pinch)

      let rotate = UIRotationGestureRecognizer(target: self, action: #selector(rotate(_:)))
      rotate.allowedTouchTypes = indirect
      rotate.cancelsTouchesInView = false
      rotate.delegate = self
      addGestureRecognizer(rotate)
    }

    func gestureRecognizer(
      _ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool { true }

    private func hoverEvent(_ g: UIHoverGestureRecognizer, id: Int, type: PointerType) -> PointerEvent {
      let p = g.location(in: self)
      var e = PointerEvent(
        pointerId: id, pointerType: type, clientX: Double(p.x), clientY: Double(p.y), timeStamp: nowMs())
      e.altKey = g.modifierFlags.contains(.alternate)
      if type == .pen {
        let alt = Double(g.altitudeAngle)
        let az = Double(g.azimuthAngle(in: self))
        e.altitudeAngle = alt
        e.azimuthAngle = az
        (e.tiltX, e.tiltY) = Self.tilt(altitude: alt, azimuth: az)
        e.rollAngle = Double(g.rollAngle)
      }
      return e
    }

    @objc private func penHover(_ g: UIHoverGestureRecognizer) {
      let e = hoverEvent(g, id: Self.PEN_HOVER_ID, type: .pen)
      switch g.state {
      case .began, .changed:
        capture.onMove(e)
        let dpr = capture.dpr
        capture.cb.onPencilHover?(
          PencilHoverPose(
            x: e.clientX * dpr, y: e.clientY * dpr, zOffset: Double(g.zOffset),
            altitude: e.altitudeAngle ?? .pi / 2, azimuth: e.azimuthAngle ?? 0, roll: e.rollAngle ?? 0))
      default:
        capture.onLeave(e)
        capture.cb.onPencilHover?(nil)
      }
    }

    @objc private func pointerHover(_ g: UIHoverGestureRecognizer) {
      let e = hoverEvent(g, id: Self.POINTER_HOVER_ID, type: .mouse)
      switch g.state {
      case .began, .changed: capture.onMove(e)
      default: capture.onLeave(e)
      }
    }

    @objc private func scroll(_ g: UIPanGestureRecognizer) {
      let t = g.translation(in: self)
      if g.state == .began { lastScroll = .zero }
      guard g.state == .began || g.state == .changed else { return }
      let dx = t.x - lastScroll.x
      let dy = t.y - lastScroll.y
      lastScroll = t
      let p = g.location(in: self)
      let m = g.modifierFlags
      capture.handleWheel(
        WheelEvent(
          deltaX: -Double(dx), deltaY: -Double(dy), clientX: Double(p.x), clientY: Double(p.y),
          ctrlKey: m.contains(.control), metaKey: m.contains(.command), altKey: m.contains(.alternate),
          shiftKey: m.contains(.shift)))
    }

    @objc private func pinch(_ g: UIPinchGestureRecognizer) {
      switch g.state {
      case .began:
        let p = g.location(in: self)
        capture.onGestureStart(clientX: Double(p.x), clientY: Double(p.y))
        capture.onGestureChange(scale: Double(g.scale))
      case .changed:
        capture.onGestureChange(scale: Double(g.scale))
      default:
        capture.onGestureEnd()
      }
    }

    @objc private func rotate(_ g: UIRotationGestureRecognizer) {
      if g.state == .began { lastRotation = 0 }
      guard g.state == .began || g.state == .changed else { return }
      let d = g.rotation - lastRotation
      lastRotation = g.rotation
      let p = g.location(in: self)
      capture.onRotateGesture(radians: Double(d), clientX: Double(p.x), clientY: Double(p.y))
    }

    // MARK: - Apple Pencil double tap / squeeze

    private func pose(_ h: UIPencilHoverPose?) -> PencilHoverPose? {
      guard let h else { return nil }
      let dpr = capture.dpr
      let loc = h.location
      return PencilHoverPose(
        x: Double(loc.x) * dpr, y: Double(loc.y) * dpr, zOffset: Double(h.zOffset),
        altitude: Double(h.altitudeAngle), azimuth: Double(h.azimuthAngle), roll: Double(h.rollAngle))
    }

    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
      capture.cb.onPencilTap?(pose(tap.hoverPose))
    }

    func pencilInteraction(
      _ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze
    ) {
      let phase: PencilPhase
      switch squeeze.phase {
      case .began: phase = .began
      case .changed: phase = .changed
      case .ended: phase = .ended
      case .cancelled: phase = .cancelled
      @unknown default: phase = .cancelled
      }
      capture.cb.onPencilSqueeze?(phase, pose(squeeze.hoverPose))
    }
  }
#endif

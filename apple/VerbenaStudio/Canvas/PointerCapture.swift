/**
 * Pointer capture for the painting surface.
 *
 * - Pen (Apple Pencil) always paints: pressure, tilt, azimuth, coalesced events.
 *   While it is down, touches are palms and are ignored.
 * - Mouse paints.
 * - A single finger paints or navigates depending on `fingerPaints`; once a
 *   pen has been seen on this device fingers default to navigation.
 * - Two fingers always pan / zoom / rotate the canvas; a two-finger tap is
 *   undo, a three-finger tap redo.
 * Browser gestures, scrolling and selection are suppressed on the surface.
 *
 * Finger strokes start after a short intent window so a second finger landing
 * a moment later turns into a gesture instead of leaving a stray dab behind.
 *
 * Native port of `packages/app/src/input/PointerCapture.ts`. The platform view
 * (`PaintCanvasView`) turns UIKit touches / AppKit mouse and tablet events into
 * `PointerEvent`s with Pointer Events semantics (CSS-pixel = point coordinates
 * relative to the view, ms timestamps, `pressure`, `tiltX`/`tiltY` in degrees,
 * `azimuthAngle`/`altitudeAngle` in radians) and calls `onDown` / `onMove` /
 * `onUp` / `onLeave` / `handleWheel` / `onGesture*`, so the logic below is the
 * TS line for line. `requestAnimationFrame` is the view's display link, which
 * calls `frame(_:)` before `engine.frame`.
 */
import Foundation
import QuartzCore

#if os(iOS)
  import UIKit
#endif

struct PointerCaptureCallbacks {
  var getView: () -> ViewTransform
  var setView: (ViewTransform) -> Void
  var onStrokeBegin: (StrokeSample) -> Void
  var onStrokeExtend: ([StrokeSample]) -> Void
  var onStrokeEnd: () -> Void
  var onPenSeen: (() -> Void)? = nil
  /** Screen px (device pixels) → used for probes etc. */
  var onTap: ((_ x: Double, _ y: Double) -> Void)? = nil
  /** Two-finger tap (undo) and three-finger tap (redo), Procreate-style. */
  var onTwoFingerTap: (() -> Void)? = nil
  var onThreeFingerTap: (() -> Void)? = nil
  /** Hover position in device pixels for the brush cursor; `visible` false when the pointer leaves. */
  var onHover: ((_ x: Double, _ y: Double, _ visible: Bool) -> Void)? = nil
  /** Canvas and surface size, so the canvas cannot be flung out of reach. */
  var getBounds: (() -> ViewBounds)? = nil
  /** A panel is open: a finger tap should only dismiss it, not leave a dab. */
  var isOverlayOpen: (() -> Bool)? = nil
  /** A navigation gesture (pan / zoom / rotate) started or ended. */
  var onNavigate: ((_ active: Bool) -> Void)? = nil

  // ---- native additions (no web equivalent)

  /**
   * Where the pen / mouse is predicted to be next (UIKit `predictedTouches`),
   * device pixels, while it paints. For the brush cursor only: never paint it.
   */
  var onPredict: ((_ x: Double, _ y: Double) -> Void)? = nil
  /** Apple Pencil hovering above the glass (iPadOS); `nil` when it leaves hover range. */
  var onPencilHover: ((PencilHoverPose?) -> Void)? = nil
  /** Apple Pencil 2 / Pro double tap. Act on `PointerCapture.preferredTapAction`. */
  var onPencilTap: ((_ hoverPose: PencilHoverPose?) -> Void)? = nil
  /** Apple Pencil Pro squeeze. Act on `PointerCapture.preferredSqueezeAction` (usually on `.ended`). */
  var onPencilSqueeze: ((_ phase: PencilPhase, _ hoverPose: PencilHoverPose?) -> Void)? = nil
}

/** Where a hovering Apple Pencil is: screen position in device px, angles in screen space. */
struct PencilHoverPose {
  var x: Double
  var y: Double
  /** Height above the glass, 0 (touching) … 1 (edge of hover range). */
  var zOffset: Double
  /** Radians, π/2 = perpendicular to the glass. */
  var altitude: Double
  /** Radians, 0 = +x, clockwise on screen (Pointer Events convention). */
  var azimuth: Double
  /** Barrel roll in radians (Apple Pencil Pro), 0 when not reported. */
  var roll: Double
}

enum PencilPhase: String {
  case began, changed, ended, cancelled
}

/** The user's system setting for a Pencil double tap / squeeze (`UIPencilPreferredAction`). */
enum PencilPreferredAction: String {
  case ignore, switchEraser, switchPrevious, showColorPalette, showInkAttributes
  case showContextualPalette, runSystemShortcut
}

enum PointerType: String {
  case mouse, pen, touch
}

/** The subset of a DOM `PointerEvent` the capture reads. Coordinates in points (CSS px) from the view's top-left. */
struct PointerEvent {
  var pointerId: Int
  var pointerType: PointerType
  var clientX: Double
  var clientY: Double
  /** ms, same clock as `nowMs()` (CACurrentMediaTime). */
  var timeStamp: Double
  /** 0 … 1; mice report 0.5 while a button is down, fingers 0 (no force). */
  var pressure: Double = 0
  /** Degrees, −90 … 90, per the Pointer Events spec. */
  var tiltX: Double = 0
  var tiltY: Double = 0
  /** Radians (Pointer Events convention) or nil when the device does not report them. */
  var azimuthAngle: Double? = nil
  var altitudeAngle: Double? = nil
  /** Barrel roll, radians (Apple Pencil Pro / Wacom Art Pen), nil when not reported. */
  var rollAngle: Double? = nil
  /** Contact size in points. */
  var width: Double = 1
  var height: Double = 1
  /** DOM `button` (0 primary, 1 middle, 2 secondary) and `buttons` bitmask (1, 4, 2). */
  var button: Int = 0
  var buttons: Int = 0
  var altKey = false
  /** `pointercancel` */
  var cancelled = false
}

/** The subset of a DOM `WheelEvent` `handleWheel` reads. */
struct WheelEvent {
  var deltaX: Double
  var deltaY: Double
  /** 0 pixels, 1 lines, 2 pages */
  var deltaMode: Int = 0
  var clientX: Double
  var clientY: Double
  var ctrlKey = false
  var metaKey = false
  var altKey = false
  var shiftKey = false
  /** A notched mouse wheel (AppKit `!hasPreciseScrollingDeltas`); the web has to guess it. */
  var notched = false
}

/** `performance.now()` on the same clock as UITouch / NSEvent timestamps and display links. */
@inline(__always) func nowMs() -> Double { CACurrentMediaTime() * 1000 }

/** A finger stroke waits this long (unless it moves) to see whether a second finger joins. */
let INTENT_MS: Double = 90
/** … and longer while a panel is open, so a tap that dismisses it never paints. */
private let INTENT_OVERLAY_MS: Double = 320
/** CSS px a finger may travel before it is clearly drawing / dragging. */
private let SLOP: Double = 5
/** CSS px the two fingers may travel and still count as a tap. */
private let TAP_SLOP: Double = 8
private let TAP_MS: Double = 300
/** CSS px over which a two-finger gesture catches up after leaving the tap dead zone. */
private let RAMP: Double = 6
/** A pinch only starts turning the canvas once the fingers have turned this far. */
private let ROTATE_DEADZONE = (8 * Double.pi) / 180
/** Inertia: time constant (ms) and the speed (device px / ms) below which it stops. */
private let FLING_TAU: Double = 280
private let FLING_MIN: Double = 0.04
private let FLING_MAX: Double = 5

private func easeOut(_ k: Double) -> Double { 1 - pow(1 - k, 3) }

@inline(__always) private func sign(_ x: Double) -> Double { x > 0 ? 1 : x < 0 ? -1 : 0 }

@MainActor
final class PointerCapture {
  private typealias Touch = Pt

  private struct Motion {
    var t: Double
    var x: Double
    var y: Double
    /** distance between the fingers (0 for a one-finger drag) */
    var d: Double
  }

  private struct Gesture {
    var ids: (Int, Int)
    var p1: Touch
    var p2: Touch
    var view: ViewTransform
    /** when the second finger landed */
    var t: Double
    var moved: Bool
    /** still catching up out of the tap dead zone (false once re-anchored on new fingers) */
    var soft: Bool
    /** the fingers have turned past the rotation dead zone */
    var rotating: Bool
    var maxTouches: Int
  }

  private struct Pending {
    var id: Int
    var x: Double
    var y: Double
    var samples: [StrokeSample]
    var timer: DispatchWorkItem
  }

  var fingerPaints = true
  /** Pressure assigned to mouse/trackpad strokes (they report none). */
  var mousePressure = 0.65
  /** Touch contacts wider than this (CSS px) are palms, not fingers. */
  var palmWidth: Double = 40
  /** Device pixel ratio applied to the render surface. */
  var dpr: Double = 1
  /** Space is held: the mouse and the pen grab the canvas instead of painting. */
  var panMode = false
  /**
   * Native: add the pen's barrel roll since the stroke began to its azimuth
   * (Apple Pencil Pro, iPadOS 17.5+; Wacom Art Pen on the Mac), so rolling the
   * pencil turns a flat brush. The UI turns it on for flat brushes.
   */
  var barrelRoll = false
  /** Native: the view's size in points (the TS reads it from getBoundingClientRect). */
  var viewWidth: Double = 0
  var viewHeight: Double = 0

  var cb: PointerCaptureCallbacks

  private var painting: Int? = nil
  private var paintingType: PointerType? = nil
  private var strokeStart: Double = 0
  private var rollStart: Double = 0
  private var pending: Pending? = nil
  /** Insertion-ordered like a JS Map. */
  private var touchIds: [Int] = []
  private var touchPos: [Int: Touch] = [:]
  private var gesture: Gesture? = nil
  private var panDrag: (x: Double, y: Double, view: ViewTransform, moved: Bool)? = nil
  /** The pointer that grabbed the canvas: a hovering pencil (or anything else) mustn't steer its pan. */
  private var panPointer: Int? = nil
  private var tapStart: (x: Double, y: Double, t: Double)? = nil
  private var motion: [Motion] = []
  private var navigating = false
  /** requestAnimationFrame callback, stepped by `frame(_:)`. */
  private var anim: ((Double) -> Void)? = nil
  private var zoomTarget: ViewTransform? = nil
  /** Reused for every `onStrokeExtend`, so a move allocates nothing once warm. */
  private var extendBuf: [StrokeSample] = []

  init(_ cb: PointerCaptureCallbacks) {
    self.cb = cb
    extendBuf.reserveCapacity(64)
    motion.reserveCapacity(32)
  }

  func destroy() {
    stopAnim()
    clearPending()
  }

  /** The display link's tick (the TS `requestAnimationFrame` callbacks). */
  func frame(_ now: Double) {
    if let step = anim { step(now) }
  }

  /** Glide to a view (fit, reset…); a new touch cancels it. */
  func animateTo(_ target: ViewTransform, ms: Double = 280) {
    stopAnim()
    let from = cb.getView()
    let t0 = nowMs()
    anim = { [weak self] now in
      guard let self else { return }
      let k = min(1, max(0, (now - t0) / ms))
      self.cb.setView(k >= 1 ? target : lerpView(from, target, easeOut(k)))
      if k >= 1 {
        self.anim = nil
        self.zoomTarget = nil
      }
    }
  }

  private func stopAnim() {
    anim = nil
    zoomTarget = nil
  }

  /**
   * Glide the zoom by a factor about a screen point (device px). Steps that
   * arrive while a glide is running stack on its target, so a fast spin of
   * the wheel or a held key keeps accelerating instead of restarting.
   */
  func zoomBy(_ factor: Double, _ sx: Double? = nil, _ sy: Double? = nil, ms: Double = 110) {
    let b = cb.getBounds?()
    let x = sx ?? (b.map { $0.sw / 2 } ?? 0)
    let y = sy ?? (b.map { $0.sh / 2 } ?? 0)
    let base = anim != nil && zoomTarget != nil ? zoomTarget! : cb.getView()
    let target = clamp(zoomAbout(base, x, y, factor))
    animateTo(target, ms: ms)
    zoomTarget = target
  }

  private func clamp(_ v: ViewTransform) -> ViewTransform {
    guard let b = cb.getBounds?() else { return v }
    return clampToCanvas(v, b)
  }

  private func setNavigating(_ on: Bool) {
    if navigating == on { return }
    navigating = on
    cb.onNavigate?(on)
  }

  private func record(_ t: Double, _ x: Double, _ y: Double, _ d: Double = 0) {
    motion.append(Motion(t: t, x: x, y: y, d: d))
    var drop = 0
    while motion.count - drop > 2 && t - motion[drop].t > 100 { drop += 1 }
    if drop > 0 { motion.removeFirst(drop) }
  }

  /** Release velocity in device px / ms over the last ~80 ms, or nil when the hand had stopped. */
  private func releaseVelocity(_ now: Double, maxScaleChange: Double = .infinity) -> (vx: Double, vy: Double)? {
    guard motion.count >= 2, let last = motion.last, let first = motion.first, now - last.t <= 60 else {
      return nil
    }
    let dt = last.t - first.t
    if dt < 8 { return nil }
    if first.d > 0 && abs(last.d / first.d - 1) > maxScaleChange { return nil }
    return ((last.x - first.x) / dt, (last.y - first.y) / dt)
  }

  private func fling(_ vx0: Double, _ vy0: Double) {
    var vx = vx0
    var vy = vy0
    let speed = hypot(vx, vy)
    if speed < 0.25 { return }
    let k = min(1, FLING_MAX / speed)
    vx *= k
    vy *= k
    stopAnim()
    var last = nowMs()
    anim = { [weak self] now in
      guard let self else { return }
      let dt = min(48, max(0, now - last))
      last = now
      let decay = exp(-dt / FLING_TAU)
      vx *= decay
      vy *= decay
      var moved = self.cb.getView()
      moved.tx += vx * dt
      moved.ty += vy * dt
      var clamped = moved
      if let b = self.cb.getBounds?() {
        let r = clampToCanvasReporting(moved, b)
        clamped = r.view
        if r.changed {
          vx = 0
          vy = 0
        }
      }
      self.cb.setView(clamped)
      if hypot(vx, vy) <= FLING_MIN { self.anim = nil }
    }
  }

  @inline(__always) private func screen(_ e: PointerEvent) -> (Double, Double) {
    (e.clientX * dpr, e.clientY * dpr)
  }

  private func sample(_ e: PointerEvent, _ t0: Double) -> StrokeSample {
    let (sx, sy) = screen(e)
    let view = cb.getView()
    let (x, y) = screenToCanvas(view, sx, sy)
    var azimuth = Double.nan
    var tiltX = e.tiltX
    var tiltY = e.tiltY
    if e.pointerType == .pen {
      if let az = e.azimuthAngle, let alt = e.altitudeAngle {
        azimuth = az - view.rotation
        // Derive tilt from altitude when the browser reports angles but not tilt.
        if tiltX == 0 && tiltY == 0 {
          let tilt = ((Double.pi / 2 - alt) * 180) / Double.pi
          tiltX = tilt * cos(az)
          tiltY = tilt * sin(az)
        }
      } else if tiltX != 0 || tiltY != 0 {
        azimuth = atan2(tiltY, tiltX) - view.rotation
      }
      // Native: rolling the barrel turns the ferrule (flat brushes).
      if barrelRoll, let roll = e.rollAngle, azimuth.isFinite {
        azimuth += roll - rollStart
      }
    }
    // Tilt is reported in screen space; counter-rotate it into canvas space.
    let rot = -view.rotation
    let c = cos(rot)
    let s = sin(rot)
    let tx = tiltX * c - tiltY * s
    let ty = tiltX * s + tiltY * c
    var p = e.pressure
    if e.pointerType == .mouse {
      p = e.buttons != 0 ? mousePressure : 0
    } else if e.pointerType == .touch {
      p = p > 0 && p != 0.5 ? p : 0.6
    }
    return StrokeSample(
      t: e.timeStamp - t0,
      x: x,
      y: y,
      p: min(1, max(0, p)),
      tiltX: tx,
      tiltY: ty,
      azimuth: azimuth)
  }

  private func shouldPaint(_ e: PointerEvent) -> Bool {
    if panMode && e.pointerType != .touch { return false }
    if e.pointerType == .pen { return true }
    if e.pointerType == .mouse { return e.button == 0 && !e.altKey && (e.buttons & 4) == 0 }
    return fingerPaints && touchIds.count == 1
  }

  /** Everything the fingers were doing stops: a pencil has landed, or the app lost focus. */
  private func dropFingers() {
    clearPending()
    if painting != nil && paintingType == .touch { finish() }
    gesture = nil
    panDrag = nil
    tapStart = nil
    motion.removeAll(keepingCapacity: true)
    setNavigating(false)
  }

  /** The app went to the background / lost focus (the TS `blur` / `visibilitychange`). */
  func reset() {
    clearTouches()
    dropFingers()
    if painting != nil { finish() }
  }

  private func clearTouches() {
    touchIds.removeAll(keepingCapacity: true)
    touchPos.removeAll(keepingCapacity: true)
  }

  private func setTouch(_ id: Int, _ p: Touch) {
    if touchPos.updateValue(p, forKey: id) == nil { touchIds.append(id) }
  }

  @discardableResult
  private func deleteTouch(_ id: Int) -> Bool {
    guard touchPos.removeValue(forKey: id) != nil else { return false }
    if let i = touchIds.firstIndex(of: id) { touchIds.remove(at: i) }
    return true
  }

  private func clearPending() {
    guard let p = pending else { return }
    p.timer.cancel()
    pending = nil
  }

  private func commitPending() {
    guard let p = pending else { return }
    p.timer.cancel()
    pending = nil
    painting = p.id
    paintingType = .touch
    cb.onHover?(p.x, p.y, false)
    cb.onStrokeBegin(p.samples[0])
    if p.samples.count > 1 { cb.onStrokeExtend(Array(p.samples[1...])) }
  }

  func onDown(_ e: PointerEvent) {
    stopAnim()
    let (sx, sy) = screen(e)
    if e.pointerType == .pen {
      cb.onPenSeen?()
      // A pencil always wins over fingers: whatever they were doing is a palm.
      dropFingers()
      clearTouches()
    }
    if e.pointerType == .touch {
      // Resting palms are wide; ignore them entirely.
      if max(e.width, e.height) > palmWidth { return }
      // While the pencil is on the glass, fingers are the hand holding it.
      if painting != nil && paintingType == .pen { return }
      setTouch(e.pointerId, Touch(x: sx, y: sy))
      if touchIds.count >= 2 {
        if gesture != nil {
          gesture!.maxTouches = max(gesture!.maxTouches, touchIds.count)
        } else {
          beginGesture(e.timeStamp)
        }
        return
      }
    }
    if let id = painting, id != e.pointerId { return }
    if shouldPaint(e) {
      strokeStart = e.timeStamp
      rollStart = e.rollAngle ?? 0
      if e.pointerType == .touch {
        let wait = cb.isOverlayOpen?() == true ? INTENT_OVERLAY_MS : INTENT_MS
        let timer = DispatchWorkItem { [weak self] in self?.commitPending() }
        var samples: [StrokeSample] = []
        samples.reserveCapacity(32)
        samples.append(sample(e, strokeStart))
        pending = Pending(id: e.pointerId, x: sx, y: sy, samples: samples, timer: timer)
        DispatchQueue.main.asyncAfter(deadline: .now() + wait / 1000, execute: timer)
        return
      }
      painting = e.pointerId
      paintingType = e.pointerType
      cb.onHover?(sx, sy, true)
      cb.onStrokeBegin(sample(e, strokeStart))
      return
    }
    // Navigation drag with a finger (or middle / alt mouse).
    panDrag = (sx, sy, cb.getView(), false)
    panPointer = e.pointerId
    tapStart = (sx, sy, e.timeStamp)
    motion.removeAll(keepingCapacity: true)
    record(e.timeStamp, sx, sy)
  }

  /** The second finger landed: whatever one finger was about to do becomes a gesture. */
  private func beginGesture(_ t: Double) {
    clearPending()
    if painting != nil && paintingType == .touch { finish() }
    panDrag = nil
    tapStart = nil
    motion.removeAll(keepingCapacity: true)
    let ids = (touchIds[0], touchIds[1])
    gesture = Gesture(
      ids: ids,
      p1: touchPos[ids.0]!,
      p2: touchPos[ids.1]!,
      view: cb.getView(),
      t: t,
      moved: false,
      soft: true,
      rotating: false,
      maxTouches: touchIds.count)
  }

  /** Re-anchor the gesture on the first two remaining fingers (one of the pair lifted). */
  private func rebaseGesture() {
    guard gesture != nil else { return }
    let ids = (touchIds[0], touchIds[1])
    gesture!.ids = ids
    gesture!.p1 = touchPos[ids.0]!
    gesture!.p2 = touchPos[ids.1]!
    gesture!.view = cb.getView()
    gesture!.soft = false
    motion.removeAll(keepingCapacity: true)
  }

  private func gesturePoints(_ g: Gesture) -> (Touch, Touch) {
    if let a = touchPos[g.ids.0], let b = touchPos[g.ids.1] { return (a, b) }
    return (touchPos[touchIds[0]]!, touchPos[touchIds[1]]!)
  }

  /**
   * `pointermove`. `coalesced` is `e.getCoalescedEvents()` (UIKit
   * `coalescedTouches`, up to 240 Hz for Apple Pencil); empty means just `e`.
   */
  func onMove(_ e: PointerEvent, _ coalesced: [PointerEvent] = []) {
    let (sx, sy) = screen(e)
    if e.pointerType == .touch {
      // Palms and touches that began elsewhere are not ours.
      if touchPos[e.pointerId] == nil { return }
      touchPos[e.pointerId] = Touch(x: sx, y: sy)
    }

    if let g = gesture, touchIds.count >= 2 {
      let (a, b) = gesturePoints(g)
      let away = max(hypot(a.x - g.p1.x, a.y - g.p1.y), hypot(b.x - g.p2.x, b.y - g.p2.y))
      let past = away / dpr - TAP_SLOP
      if !g.moved {
        if past <= 0 { return }
        gesture!.moved = true
        setNavigating(true)
      }
      let mid = Pt(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2)
      record(e.timeStamp, mid.x, mid.y, hypot(b.x - a.x, b.y - a.y))
      var next = composeGesture(g.view, g.p1, g.p2, a, b)
      // Catch up with the fingers over a few px after the tap dead zone,
      // instead of jumping by it.
      if g.soft && past < RAMP {
        let k = max(0, past) / RAMP
        next = lerpView(g.view, next, k * (2 - k))
      }
      // A pinch keeps the canvas upright until the fingers clearly turn; then
      // it turns from where it is, without a jump.
      var turn = next.rotation - g.view.rotation
      if !g.rotating && abs(turn) > ROTATE_DEADZONE { gesture!.rotating = true }
      turn = gesture!.rotating ? turn - sign(turn) * ROTATE_DEADZONE : 0
      next = rotateAbout(next, mid.x, mid.y, g.view.rotation + turn - next.rotation)
      cb.setView(clamp(next))
      return
    }

    if e.pointerType != .touch && painting == nil {
      cb.onHover?(sx, sy, !panMode && panDrag == nil)
    }

    // (No `if let` copy of `pending`: it would make each append copy the samples.)
    if pending?.id == e.pointerId {
      if coalesced.isEmpty {
        pending!.samples.append(sample(e, strokeStart))
      } else {
        for ev in coalesced { pending!.samples.append(sample(ev, strokeStart)) }
      }
      if hypot(sx - pending!.x, sy - pending!.y) > SLOP * dpr { commitPending() }
      return
    }

    if painting == e.pointerId {
      extendBuf.removeAll(keepingCapacity: true)
      if coalesced.isEmpty {
        extendBuf.append(sample(e, strokeStart))
      } else {
        for ev in coalesced { extendBuf.append(sample(ev, strokeStart)) }
      }
      cb.onStrokeExtend(extendBuf)
      if e.pointerType != .touch { cb.onHover?(sx, sy, true) }
      return
    }

    if let d = panDrag, e.pointerId == panPointer, e.buttons != 0 || e.pointerType != .mouse {
      if !d.moved && hypot(sx - d.x, sy - d.y) > SLOP * dpr {
        panDrag!.moved = true
        setNavigating(true)
      }
      var v = d.view
      v.tx = d.view.tx + (sx - d.x)
      v.ty = d.view.ty + (sy - d.y)
      cb.setView(clamp(v))
      record(e.timeStamp, sx, sy)
    }
  }

  /** Native: UIKit's predicted position of a painting pen / mouse, for the brush cursor only. */
  func onPredicted(_ e: PointerEvent) {
    guard painting == e.pointerId, e.pointerType != .touch else { return }
    let (sx, sy) = screen(e)
    cb.onPredict?(sx, sy)
  }

  /** `pointerup` and `pointercancel` (`e.cancelled`). */
  func onUp(_ e: PointerEvent) {
    let cancelled = e.cancelled
    if e.pointerType == .touch {
      if !deleteTouch(e.pointerId) { return }
      if let g = gesture {
        if touchIds.count >= 2 {
          rebaseGesture()
          return
        }
        gesture = nil
        panDrag = nil
        if g.moved {
          // The canvas stays exactly where the fingers left it.
          setNavigating(false)
        } else if !cancelled && e.timeStamp - g.t < TAP_MS {
          if g.maxTouches >= 3 { cb.onThreeFingerTap?() } else { cb.onTwoFingerTap?() }
        }
        motion.removeAll(keepingCapacity: true)
        return
      }
    }

    if let p = pending, p.id == e.pointerId {
      if cancelled {
        clearPending()
        return
      }
      let (sx, sy) = screen(e)
      if cb.isOverlayOpen?() == true && hypot(sx - p.x, sy - p.y) <= SLOP * dpr {
        // A tap outside an open panel closes it; it is not a brush mark.
        clearPending()
        cb.onTap?(sx, sy)
        return
      }
      commitPending()
      finish()
      return
    }

    if painting == e.pointerId {
      finish()
      return
    }

    if let d = panDrag, let ts = tapStart {
      let (sx, sy) = screen(e)
      let dist = hypot(sx - ts.x, sy - ts.y)
      if !cancelled && dist < 6 * dpr && e.timeStamp - ts.t < TAP_MS {
        cb.onTap?(sx, sy)
      } else if d.moved {
        setNavigating(false)
        let v = cancelled || e.pointerType == .mouse ? nil : releaseVelocity(e.timeStamp)
        if let v { fling(v.vx, v.vy) }
      }
    }
    panDrag = nil
    tapStart = nil
    motion.removeAll(keepingCapacity: true)
  }

  /** `pointerleave` (the mouse / a hovering pen left the surface). */
  func onLeave(_ e: PointerEvent) {
    if e.pointerType != .touch { cb.onHover?(0, 0, false) }
    if painting == e.pointerId && e.pointerType == .mouse { finish() }
  }

  private func finish() {
    painting = nil
    cb.onStrokeEnd()
  }

  /**
   * Figma-style wheel. Two-finger scroll (or a mouse wheel) pans; ⇧ turns a
   * vertical wheel into a horizontal pan. A trackpad pinch arrives as a wheel
   * event with ctrlKey and follows the fingers 1:1; ⌘ / ctrl + wheel zooms too
   * (glided when it comes from a notched wheel). ⌥ + wheel rotates.
   */
  func handleWheel(_ e: WheelEvent) {
    let sx = e.clientX * dpr
    let sy = e.clientY * dpr
    let v = cb.getView()
    let unit: Double = e.deltaMode == 1 ? 16 : e.deltaMode == 2 ? viewHeight : 1
    var dx = e.deltaX * unit
    var dy = e.deltaY * unit
    if e.altKey && !e.ctrlKey && !e.metaKey {
      stopAnim()
      cb.setView(clamp(rotateAbout(v, sx, sy, (dy != 0 ? dy : dx) * 0.002)))
      return
    }
    if e.ctrlKey || e.metaKey {
      if isMouseWheel(e) {
        // One notch (~100 px) is about ×1.4, glided; fast spins stack.
        zoomBy(exp(-max(-300, min(300, dy)) * 0.0034), sx, sy)
        return
      }
      // Trackpad pinch: Chromium reports deltaY = −100·ln(finger scale), so
      // exp(−deltaY / 100) keeps the canvas point under the fingers exactly.
      stopAnim()
      let d = max(-50, min(50, dy))
      cb.setView(clamp(zoomAbout(v, sx, sy, exp(-d / 100))))
      return
    }
    if e.shiftKey && dx == 0 {
      dx = dy
      dy = 0
    }
    stopAnim()
    var next = v
    next.tx = v.tx - dx * dpr
    next.ty = v.ty - dy * dpr
    cb.setView(clamp(next))
  }

  /** Safari's `gesture*` events: a trackpad pinch (Mac magnify, iPad trackpad pinch), 1:1 with the fingers. */
  private var pinch: (scale: Double, x: Double, y: Double)? = nil

  func onGestureStart(clientX: Double, clientY: Double) {
    if !touchIds.isEmpty { return }
    stopAnim()
    pinch = (1, clientX, clientY)
  }

  /** `scale` is cumulative since `onGestureStart`, like `GestureEvent.scale`. */
  func onGestureChange(scale: Double) {
    guard let p = pinch, touchIds.isEmpty else { return }
    let factor = scale / p.scale
    pinch!.scale = scale
    cb.setView(clamp(zoomAbout(cb.getView(), p.x * dpr, p.y * dpr, factor)))
  }

  func onGestureEnd() {
    pinch = nil
  }

  /** Native: a trackpad rotation (Mac rotate gesture, iPad trackpad), radians clockwise on screen. */
  func onRotateGesture(radians: Double, clientX: Double, clientY: Double) {
    if !touchIds.isEmpty || radians == 0 { return }
    stopAnim()
    cb.setView(clamp(rotateAbout(cb.getView(), clientX * dpr, clientY * dpr, radians)))
  }

  /** Native: the user's system setting for a Pencil double tap (iPadOS). */
  static var preferredTapAction: PencilPreferredAction {
    #if os(iOS)
      return PencilPreferredAction(UIPencilInteraction.preferredTapAction)
    #else
      return .ignore
    #endif
  }

  /** Native: the user's system setting for an Apple Pencil Pro squeeze (iPadOS 17.5+). */
  static var preferredSqueezeAction: PencilPreferredAction {
    #if os(iOS)
      return PencilPreferredAction(UIPencilInteraction.preferredSqueezeAction)
    #else
      return .ignore
    #endif
  }

  /** Native: Settings › Apple Pencil › "Only Draw with Apple Pencil" — a sensible default for `fingerPaints`. */
  static var prefersPencilOnlyDrawing: Bool {
    #if os(iOS)
      return UIPencilInteraction.prefersPencilOnlyDrawing
    #else
      return false
    #endif
  }

  /** Native: Settings › Apple Pencil › "Show Hover Preview" — whether hover should show the brush cursor. */
  static var prefersHoverToolPreview: Bool {
    #if os(iOS)
      return UIPencilInteraction.prefersHoverToolPreview
    #else
      return true
    #endif
  }
}

/**
 * A notched mouse wheel rather than a trackpad: line/page deltas (Firefox), or
 * whole ticks of 40 px or more (macOS Chromium 40, Windows 100 / 120). A
 * trackpad pinch reports small fractional deltas. Natively AppKit says which
 * (`notched`), so the guess is only the fallback.
 */
func isMouseWheel(_ e: WheelEvent) -> Bool {
  if e.notched { return true }
  if e.deltaMode != 0 { return true }
  return e.deltaX == 0 && abs(e.deltaY) >= 40 && e.deltaY.rounded() == e.deltaY
}

#if os(iOS)
  extension PencilPreferredAction {
    init(_ a: UIPencilPreferredAction) {
      switch a {
      case .ignore: self = .ignore
      case .switchEraser: self = .switchEraser
      case .switchPrevious: self = .switchPrevious
      case .showColorPalette: self = .showColorPalette
      case .showInkAttributes: self = .showInkAttributes
      case .showContextualPalette: self = .showContextualPalette
      case .runSystemShortcut: self = .runSystemShortcut
      @unknown default: self = .ignore
      }
    }
  }
#endif

import Foundation

/**
 * Turns raw pointer samples into fixed-spacing simulation substeps.
 *
 * Deterministic: the same samples always yield the same substeps, regardless of
 * frame timing. Leftover travel is carried across frames, and the number of
 * substeps processed per frame is capped (overflow is processed next frame).
 */
struct SchedulerOptions: Hashable, Sendable {
  /** distance between substeps, px */
  var spacing: Double
  /** cap per `take()` call */
  var maxPerFrame: Int
}

private let DEG = Double.pi / 180

private func tiltVector(_ s: StrokeSample) -> (Double, Double) {
  // Pointer Events: tiltX is the angle between the Y–Z plane and the pen; the
  // projection of the barrel onto the canvas points along (tan tiltX, tan tiltY).
  let tx = tan(s.tiltX * DEG)
  let ty = tan(s.tiltY * DEG)
  let m = jsHypot(tx, ty)
  if m < 1e-6 { return (0, 0) }
  let angle = atan(m)  // tilt from vertical
  let k = sin(angle) / m
  return (tx * k, ty * k)
}

final class StrokeScheduler {
  private var queue: [Substep] = []
  private var last: StrokeSample? = nil
  private var carry: Double = 0
  private var lastT: Double = 0
  let opts: SchedulerOptions

  /** `Partial<SchedulerOptions>`: omitted fields take the defaults (spacing 0.75 px, 96 per frame). */
  init(spacing: Double? = nil, maxPerFrame: Int? = nil) {
    opts = SchedulerOptions(spacing: spacing ?? 0.75, maxPerFrame: maxPerFrame ?? 96)
    queue.reserveCapacity(256)
  }

  func reset() {
    queue.removeAll(keepingCapacity: true)
    last = nil
    carry = 0
    lastT = 0
  }

  /** Feed one or more raw samples (already coalesced, in order). */
  func push<S: Sequence>(_ samples: S) where S.Element == StrokeSample {
    for s in samples { pushOne(s) }
  }

  private func pushOne(_ s: StrokeSample) {
    let prevOpt = last
    last = s
    guard let prev = prevOpt else {
      let (tx, ty) = tiltVector(s)
      queue.append(
        Substep(
          x: s.x,
          y: s.y,
          p: s.p,
          tiltX: tx,
          tiltY: ty,
          azimuth: s.azimuth,
          dt: 0.001,
          // The first contact is a dab: give it one spacing of travel so the
          // bristles deposit even before the pen moves.
          ds: opts.spacing))
      lastT = s.t
      carry = opts.spacing
      return
    }
    let dx = s.x - prev.x
    let dy = s.y - prev.y
    let dist = jsHypot(dx, dy)
    let dtTotal = max(0, (s.t - prev.t) / 1000)
    if dist < 1e-6 {
      // Stationary dwell: pressure changes still matter (press harder in place).
      if abs(s.p - prev.p) > 0.02 {
        let (tx, ty) = tiltVector(s)
        queue.append(
          Substep(
            x: s.x,
            y: s.y,
            p: s.p,
            tiltX: tx,
            tiltY: ty,
            azimuth: s.azimuth,
            dt: max(dtTotal, 0.001),
            ds: 0))
      }
      lastT = s.t
      return
    }
    let spacing = opts.spacing
    var d = carry
    let (tx0, ty0) = tiltVector(prev)
    let (tx1, ty1) = tiltVector(s)
    // The previous substep sits `spacing - carry` before this segment's start.
    var lastF = (carry - spacing) / dist
    while d <= dist {
      let f = d / dist
      let t = prev.t + (s.t - prev.t) * f
      queue.append(
        Substep(
          x: prev.x + dx * f,
          y: prev.y + dy * f,
          p: prev.p + (s.p - prev.p) * f,
          tiltX: tx0 + (tx1 - tx0) * f,
          tiltY: ty0 + (ty1 - ty0) * f,
          azimuth: s.azimuth.isFinite ? s.azimuth : prev.azimuth,
          dt: max((t - lastT) / 1000, 0.00025),
          ds: (f - lastF) * dist))
      lastT = t
      lastF = f
      d += spacing
    }
    carry = d - dist
  }

  /** Take up to `maxPerFrame` substeps for this frame. */
  func take() -> [Substep] {
    let n = min(queue.count, opts.maxPerFrame)
    let out = Array(queue[0..<n])
    queue.removeFirst(n)
    return out
  }

  var pending: Int { queue.count }
}

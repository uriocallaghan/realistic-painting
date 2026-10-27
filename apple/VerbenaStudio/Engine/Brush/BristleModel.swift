/**
 * CPU bristle dynamics — the reference model.
 *
 * The brush is a set of bristles attached to a rigid ferrule that follows the
 * pen. Each bristle tip is a damped spring that lags behind its rest position,
 * drags when in contact, and splays under pressure. The CPU owns the geometry
 * (positions, contact force, velocity) because it is cheap (≈150 bristles ×
 * ≤96 substeps per frame) and because it lets us bin splats spatially before
 * the GPU deposit pass. Paint load, pickup and depletion run on the GPU
 * (see shaders/bristle_load.wgsl) but `stepLoad` below is the CPU twin
 * used by the unit tests.
 *
 * Established: spring–damper bristles with contact friction (Baxter & Lin,
 * "A versatile interactive 3D brush model", 2004; Chu & Tai 2002).
 * Approximation: contact is computed against a flat canvas — the painted
 * relief does not push bristles yet (see docs/ROADMAP.md).
 *
 * Numerics: the TS keeps per-bristle data in Float32Arrays and computes in
 * doubles; this port does the same (stores round through `Float`, maths in
 * `Double`), so the splats are bit-identical to the web's.
 */
import Foundation

struct Substep: Sendable {
  var x: Double
  var y: Double
  /** pressure 0..1 */
  var p: Double
  /** tilt as a unit-ish vector in canvas space times sin(tilt angle) (0,0 = vertical) */
  var tiltX: Double
  var tiltY: Double
  /** barrel azimuth in radians or NaN */
  var azimuth: Double
  /** seconds since previous substep */
  var dt: Double
  /** travel distance in px since previous substep */
  var ds: Double
}

/** Per-bristle static layout, generated once per stroke from the seed. */
struct BristleLayout: Sendable {
  /** rest offset in brush frame, px (u across the ferrule width, v across its thickness) */
  var u: [Float]
  var v: [Float]
  /** relative length delta, px (longer bristles touch first) */
  var lenDelta: [Float]
  var stiffness: [Float]
  /** per-bristle pigment ratio jitter (secondary fraction offset) */
  var mixJitter: [Float]
  /** per-bristle footprint radius factor (hair thickness varies) */
  var radius: [Float]
  /** per-bristle wander: spatial frequency (rad/px) and phase of the lateral drift */
  var wFreq: [Float]
  var wPhase: [Float]
  var count: Int
}

/** Output geometry for one substep × all bristles. Flat arrays, 8 floats per splat. */
let SPLAT_FLOATS = 8

/**
 * Splat field 6 packs the bristle index with the hair's *lead*: how far ahead
 * of the hair, along the travel, the brush first meets the canvas (the front
 * of the footprint plus a tip radius). Paint is read there, not under the
 * hair, so a stroke never re-reads the paint its own front rows laid an
 * instant ago. Exact in f32: index < 4096, lead < 256 px in 1/16 px steps.
 */
private let LEAD_STEPS: Double = 16
private let LEAD_SLOTS: Double = 4096

@inline(__always)
func packBristleLead(_ bristle: Int, _ leadPx: Double) -> Double {
  Double(bristle) * LEAD_SLOTS + min(LEAD_SLOTS - 1, max(0, jsRound(leadPx * LEAD_STEPS)))
}
func splatBristle(_ field: Double) -> Int {
  Int(floor(field / LEAD_SLOTS))
}
func splatLead(_ field: Double) -> Double {
  field.truncatingRemainder(dividingBy: LEAD_SLOTS) / LEAD_STEPS
}

func makeLayout(_ preset: BrushPreset, _ size: Double, _ seed: Int) -> BristleLayout {
  var g = Mulberry32(seed)
  let n = hairCount(preset, size)
  var u = [Float](repeating: 0, count: n)
  var v = [Float](repeating: 0, count: n)
  var lenDelta = [Float](repeating: 0, count: n)
  var stiffness = [Float](repeating: 0, count: n)
  var mixJitter = [Float](repeating: 0, count: n)
  var radius = [Float](repeating: 0, count: n)
  var wFreq = [Float](repeating: 0, count: n)
  var wPhase = [Float](repeating: 0, count: n)
  let len = size * preset.lengthFactor
  let hs = hairScale(preset, size)
  let grow = hairGrowth(preset, size)
  let dn = Double(n)
  func rnd() -> Double { g.next() }
  func jitter() -> Double { (rnd() - 0.5) * 2 * preset.lengthJitter * len }
  for i in 0..<n {
    stiffness[i] = Float(preset.stiffness * (0.8 + rnd() * 0.4))
    mixJitter[i] = Float((rnd() - 0.5) * 0.5)
    radius[i] = Float((0.8 + rnd() * 0.4) * hs)
    // Wavelengths of 25–90 px (longer on a big brush): hairs drift slowly, not jitter.
    wFreq[i] = Float((2 * Double.pi) / ((25 + rnd() * 65) * grow))
    wPhase[i] = Float(rnd() * 2 * Double.pi)
  }
  // Tufts: wet hairs stick together. Each hair is pulled towards one of a few
  // tuft centres spread across the ferrule, which opens small gaps between
  // tufts — the striations of a real bristle mark.
  func tuftsAcross(_ width: Double) -> [Double] {
    let k = max(3, jsRound(width / (3.4 * hs)))
    var centres: [Double] = []
    var c = 0.0
    while c < k {
      centres.append(((c + 0.5 + (rnd() - 0.5) * 0.6) / k - 0.5) * width)
      c += 1
    }
    return centres
  }
  func pullToTuft(_ x: Double, _ centres: [Double]) -> Double {
    var best = centres[0]
    for c in centres where abs(c - x) < abs(best - x) { best = c }
    return x + (best - x) * preset.clump * (0.55 + 0.45 * rnd())
  }

  switch preset.shape {
  case .round:
    // Hairs fill a disc and converge to a point: the centre is longest, so a
    // light touch draws a thin line and pressure opens the brush up.
    let R = size / 2
    for i in 0..<n {
      let di = Double(i)
      let r = R * ((di + 0.5) / dn).squareRoot()
      let a = di * 2.399963 + rnd() * 0.3  // golden angle: even disc coverage
      u[i] = Float(cos(a) * r)
      v[i] = Float(sin(a) * r)
      lenDelta[i] = Float(-((r / R) * (r / R)) * len * 0.35 + jitter())
    }
    if preset.clump > 0 {
      let centres = tuftsAcross(size)
      for i in 0..<n { u[i] = Float(pullToTuft(Double(u[i]), centres)) }
    }
  case .fan:
    // Few hairs on a wide arc, in small clumps with gaps between them.
    let clumps = max(4, jsRound(Double(preset.bristleCount) / 4))
    for i in 0..<n {
      let c = floor((Double(i) * clumps) / dn)
      let cu = ((c + 0.5) / clumps - 0.5) * size
      u[i] = Float(cu + (rnd() - 0.5) * (size / clumps) * 0.35)
      v[i] = Float((rnd() - 0.5) * max(1.5, size * preset.aspect))
      // The arc: outer hairs are a little shorter.
      let e = (2 * cu) / size
      lenDelta[i] = Float(-e * e * len * 0.06 + jitter())
    }
  case .knife:
    // One straight, rigid edge. No jitter: a blade is not a bundle of hairs.
    for i in 0..<n {
      u[i] = Float(((Double(i) + 0.5) / dn - 0.5) * size)
      v[i] = 0
      lenDelta[i] = 0
      radius[i] = Float(hs)
      stiffness[i] = Float(preset.stiffness)
      mixJitter[i] = 0  // a blade carries one uniform gob of paint
    }
  case .flat, .bright, .filbert:
    // flat, bright, filbert: a jittered grid across width × thickness.
    let width = size
    let thick = max(1.5, size * preset.aspect)
    let cols = max(2, jsRound((dn * (width / thick)).squareRoot()))
    let rows = max(1, ceil(dn / cols))
    var i = 0
    var r = 0.0
    while r < rows && i < n {
      var c = 0.0
      while c < cols && i < n {
        let cu = ((c + 0.5) / cols - 0.5) * width
        let cv = ((r + 0.5) / rows - 0.5) * thick
        let cellW = width / cols
        let cellH = thick / rows
        u[i] = Float(cu + (rnd() - 0.5) * cellW * 0.9)
        v[i] = Float(cv + (rnd() - 0.5) * cellH * 0.9)
        // Edge bristles of a worn brush are slightly shorter.
        let edge = abs(cu) / (width * 0.5)
        lenDelta[i] = Float(jitter() - edge * edge * 0.04 * len)
        // Stray hairs: a few bristles stick out sideways and are a little
        // short, so the stroke edge is ragged instead of ruler-straight.
        if preset.shape != .bright && rnd() < 0.08 {
          let ui = Double(u[i])
          u[i] = Float(ui + jsSign(ui) * (0.6 + rnd() * 1.2) * hs)
          let vi = Double(v[i])
          v[i] = Float(vi + jsSign(vi) * (0.3 + rnd() * 0.6) * hs)
          let li = Double(lenDelta[i])
          lenDelta[i] = Float(li - (0.4 + rnd() * 1.2))
        }
        i += 1
        c += 1
      }
      r += 1
    }
    if preset.clump > 0 {
      let centres = tuftsAcross(width)
      for k in 0..<n { u[k] = Float(pullToTuft(Double(u[k]), centres)) }
    }
    if preset.shape == .filbert {
      for k in 0..<n {
        let q = Double(u[k]) / (width * 0.5)
        let eu = q * q
        lenDelta[k] = Float(Double(lenDelta[k]) - eu * eu * 0.25 * len)
      }
    }
  }
  return BristleLayout(
    u: u, v: v, lenDelta: lenDelta, stiffness: stiffness, mixJitter: mixJitter, radius: radius, wFreq: wFreq,
    wPhase: wPhase, count: n)
}

/** Bounding box of all contacting splats (inclusive, px). */
struct SplatBBox: Hashable, Sendable {
  var x0: Double
  var y0: Double
  var x1: Double
  var y1: Double
}

struct SplatGeometry {
  /** [x, y, radius, force, vx, vy, bristleIndex, substepIndex] per splat */
  var data: [Float]
  var count: Int
  /** bounding box of all contacting splats (inclusive, px), or nil */
  var bbox: SplatBBox?
}

/**
 * Dynamic bristle state for one stroke. Call `begin` at pointer-down, then
 * `step` for every substep batch.
 */
final class BrushSimulator {
  let layout: BristleLayout
  let preset: BrushPreset
  let size: Double
  /**
   * One block of `11 × count` floats: the layout (u, v, lenDelta, stiffness,
   * radius, wFreq, wPhase) copied for the hot loop, then the dynamic state
   * tx, ty, vx, vy (the TS Float32Arrays).
   */
  private let buf: UnsafeMutablePointer<Float>
  private let n: Int
  private var theta: Double = 0
  private var hasTheta = false
  private var lastX: Double = 0
  private var lastY: Double = 0
  /** distance travelled since `begin`, px — drives the hairs' lateral wander */
  private var dist: Double = 0
  private let wanderAmp: Double
  private let bladeSkew: Double
  private let len: Double
  private let penMax: Double
  /** The longest bristle reaches the canvas first. */
  private let lenOffset: Double

  @inline(__always) private var u: UnsafeMutablePointer<Float> { buf }
  @inline(__always) private var v: UnsafeMutablePointer<Float> { buf + n }
  @inline(__always) private var lenDelta: UnsafeMutablePointer<Float> { buf + 2 * n }
  @inline(__always) private var stiffness: UnsafeMutablePointer<Float> { buf + 3 * n }
  @inline(__always) private var radius: UnsafeMutablePointer<Float> { buf + 4 * n }
  @inline(__always) private var wFreq: UnsafeMutablePointer<Float> { buf + 5 * n }
  @inline(__always) private var wPhase: UnsafeMutablePointer<Float> { buf + 6 * n }
  @inline(__always) private var tx: UnsafeMutablePointer<Float> { buf + 7 * n }
  @inline(__always) private var ty: UnsafeMutablePointer<Float> { buf + 8 * n }
  @inline(__always) private var vx: UnsafeMutablePointer<Float> { buf + 9 * n }
  @inline(__always) private var vy: UnsafeMutablePointer<Float> { buf + 10 * n }

  init(_ preset: BrushPreset, _ size: Double, _ seed: Int) {
    self.preset = preset
    self.size = size
    layout = makeLayout(preset, size, seed)
    n = layout.count
    let count = layout.count
    let block = UnsafeMutablePointer<Float>.allocate(capacity: max(1, 11 * count))
    block.initialize(repeating: 0, count: max(1, 11 * count))
    let arrays = [layout.u, layout.v, layout.lenDelta, layout.stiffness, layout.radius, layout.wFreq, layout.wPhase]
    for (k, a) in arrays.enumerated() {
      a.withUnsafeBufferPointer { src in
        if let base = src.baseAddress { (block + k * count).update(from: base, count: count) }
      }
    }
    buf = block
    len = size * preset.lengthFactor
    // A big brush is not a magnified small one: its hairs wander about as far
    // as a small brush's do, relative to their spacing.
    wanderAmp = (size * preset.wander) / hairGrowth(preset, size).squareRoot()
    bladeSkew = preset.shape == .knife ? -0.6 : 0
    penMax = max(1, size * preset.penetration)
    var maxDelta = -Double.infinity
    for i in 0..<n { maxDelta = max(maxDelta, Double(layout.lenDelta[i])) }
    lenOffset = maxDelta
  }

  deinit {
    buf.deallocate()
  }

  func begin(_ x: Double, _ y: Double, _ azimuth: Double) {
    lastX = x
    lastY = y
    dist = 0
    hasTheta = azimuth.isFinite
    theta = hasTheta ? azimuth + Double.pi / 2 : 0
    let c = cos(theta + bladeSkew)
    let s = sin(theta + bladeSkew)
    let u = self.u, v = self.v, tx = self.tx, ty = self.ty, vx = self.vx, vy = self.vy
    for i in 0..<n {
      let ui = Double(u[i])
      let vi = Double(v[i])
      tx[i] = Float(x + ui * c - vi * s)
      ty[i] = Float(y + ui * s + vi * c)
      vx[i] = 0
      vy[i] = 0
    }
  }

  /** Advance all bristles through `steps` and return their contact splats (allocates the output). */
  func step(_ steps: [Substep]) -> SplatGeometry {
    var out: [Float] = []
    return step(steps[...], out: &out)
  }

  /** Same, writing into `out` (grown when too small, so a scratch array is reused across batches). */
  func step(_ steps: [Substep], out: inout [Float]) -> SplatGeometry {
    step(steps[...], out: &out)
  }

  /**
   * Advance all bristles through `steps` and return their contact splats.
   * The geometry's `data` shares `out`'s storage: drop it before the next call
   * or that call copies the buffer.
   */
  func step(_ steps: ArraySlice<Substep>, out: inout [Float]) -> SplatGeometry {
    let need = steps.count * n * SPLAT_FLOATS
    if out.count < need { out = [Float](repeating: 0, count: need) }
    let damping = preset.damping
    let friction = preset.friction
    let splay = preset.splay
    let tipRadius = preset.tipRadius
    let tipRadiusGain = preset.tipRadiusGain
    let wAmp = wanderAmp
    let hasWander = wAmp != 0 && !wAmp.isNaN
    var count = 0
    var bx0 = Double.infinity
    var by0 = Double.infinity
    var bx1 = -Double.infinity
    var by1 = -Double.infinity

    // Without a stylus azimuth the ferrule's orientation comes from the travel.
    // The touch-down substep has none yet, so take it from the first substep
    // that moves: otherwise a flat or a knife lands sideways and stamps its
    // full width as a stray line at the start of the stroke.
    if !hasTheta {
      for st in steps {
        let mx = st.x - lastX
        let my = st.y - lastY
        if mx * mx + my * my > 0.0025 {
          theta = atan2(my, mx) + Double.pi / 2
          hasTheta = true
          break
        }
      }
    }

    let u = self.u, v = self.v, lenDelta = self.lenDelta, stiffness = self.stiffness
    let radius = self.radius, wFreq = self.wFreq, wPhase = self.wPhase
    let txs = self.tx, tys = self.ty, vxs = self.vx, vys = self.vy
    let len = self.len, penMax = self.penMax, lenOffset = self.lenOffset
    let maxLag = len * 0.25

    out.withUnsafeMutableBufferPointer { data in
      var si = 0
      for st in steps {
        let dt = clamp(st.dt, 0.00025, 0.004)
        // Ferrule orientation: barrel azimuth when the stylus reports it, otherwise
        // the (lagged) travel direction so the flat face trails the motion.
        let dx = st.x - lastX
        let dy = st.y - lastY
        if st.azimuth.isFinite {
          theta = st.azimuth + Double.pi / 2
        } else if dx * dx + dy * dy > 0.0025 {
          let target = atan2(dy, dx) + Double.pi / 2
          if !hasTheta {
            theta = target
            hasTheta = true
          } else {
            var d = target - theta
            while d > Double.pi { d -= 2 * Double.pi }
            while d < -Double.pi { d += 2 * Double.pi }
            // A flat brush is symmetric under 180° rotation.
            if d > Double.pi / 2 { d -= Double.pi }
            if d < -Double.pi / 2 { d += Double.pi }
            theta += d * clamp(st.ds * 0.08, 0.02, 0.35)
          }
        }
        // A knife is dragged at an angle, trailing like a squeegee held askew.
        let th = theta + bladeSkew
        lastX = st.x
        lastY = st.y
        self.dist += st.ds
        let dist = self.dist

        let c = cos(th)
        let s = sin(th)
        let pen = st.p * penMax
        let fan = 1 + splay * st.p
        // Front of the footprint along the travel: the farthest hair ahead.
        let dl = jsHypot(dx, dy)
        let tdx = dl > 1e-4 ? dx / dl : 0
        let tdy = dl > 1e-4 ? dy / dl : 0
        var front = 0.0
        for i in 0..<n {
          let ui = Double(u[i])
          let vi = Double(v[i])
          let a = (ui * fan * c - vi * fan * s) * tdx + (ui * fan * s + vi * fan * c) * tdy
          if a > front { front = a }
        }
        // Tilt leans the tips slightly away from the barrel and loads the
        // leading side. Kept small so the mark stays under the pen tip.
        let tiltMag = (st.tiltX * st.tiltX + st.tiltY * st.tiltY).squareRoot()
        let leanX = st.tiltX * len * 0.15
        let leanY = st.tiltY * len * 0.15

        for i in 0..<n {
          // Lateral drift across the ferrule, two incommensurate harmonics.
          let ph = dist * Double(wFreq[i]) + Double(wPhase[i])
          let drift = hasWander ? wAmp * (sin(ph) + 0.45 * sin(ph * 2.71 + 1.3)) : 0
          let ru = (Double(u[i]) + drift) * fan
          let rv = Double(v[i]) * fan
          let gx = st.x + ru * c - rv * s + leanX
          let gy = st.y + ru * s + rv * c + leanY
          // Contact: deeper on the side the barrel leans towards.
          let side = tiltMag > 1e-4 ? ((gx - st.x) * st.tiltX + (gy - st.y) * st.tiltY) / len : 0
          let contact = pen + (Double(lenDelta[i]) - lenOffset) + side * penMax * 1.5
          let force = st.p > 0 && contact > 0 ? min(1.5, pow(contact / penMax, 0.8)) : 0

          // Spring–damper towards the goal; extra drag while touching paint.
          let k = Double(stiffness[i])
          let cdamp = damping + (force > 0 ? friction * min(1, force) : 0)
          var px = Double(txs[i])
          var py = Double(tys[i])
          var vx = Double(vxs[i])
          var vy = Double(vys[i])
          let ax = k * (gx - px) - cdamp * vx
          let ay = k * (gy - py) - cdamp * vy
          vx += ax * dt
          vy += ay * dt
          px += vx * dt
          py += vy * dt
          // A bristle cannot stretch beyond its length from the root.
          let ex = px - gx
          let ey = py - gy
          let e2 = ex * ex + ey * ey
          if e2 > maxLag * maxLag {
            let e = e2.squareRoot()
            px = gx + (ex / e) * maxLag
            py = gy + (ey / e) * maxLag
          }
          txs[i] = Float(px)
          tys[i] = Float(py)
          vxs[i] = Float(vx)
          vys[i] = Float(vy)

          if force > 0 {
            let r = (tipRadius + tipRadiusGain * min(1, force)) * Double(radius[i])
            let o = count * SPLAT_FLOATS
            data[o] = Float(px)
            data[o + 1] = Float(py)
            data[o + 2] = Float(r)
            data[o + 3] = Float(force)
            data[o + 4] = Float(vx)
            data[o + 5] = Float(vy)
            let ahead = (px - st.x) * tdx + (py - st.y) * tdy
            data[o + 6] = Float(packBristleLead(i, dl > 1e-4 ? max(0, front - ahead) + r * LEAD_RADII : 0))
            data[o + 7] = Float(si)
            count += 1
            if px - r < bx0 { bx0 = px - r }
            if py - r < by0 { by0 = py - r }
            if px + r > bx1 { bx1 = px + r }
            if py + r > by1 { by1 = py + r }
          }
        }
        si += 1
      }
    }
    return SplatGeometry(
      data: out, count: count, bbox: count > 0 ? SplatBBox(x0: bx0, y0: by0, x1: bx1, y1: by1) : nil)
  }
}

/* ------------------------------------------------------------------ */
/* CPU twin of the GPU load/pickup/depletion pass (for tests)           */
/* ------------------------------------------------------------------ */

struct LoadState: Sendable {
  /** clean paint up the hair, µm·px² */
  var load: Double
  /** reservoir of a fully loaded brush; saturation = load / loadMax drives capillary flow */
  var loadMax: Double
  /** linear reflectance of the reservoir paint */
  var pigment: RGB
  /** hiding power of the reservoir paint */
  var hiding: Double
  /** paint on the tip film, µm·px² (this is what touches the canvas) */
  var tipMass: Double
  var tip: RGB
  var tipHiding: Double
  var wet: Double
}

/** Paint under the hair (the film it scrapes): colour, wetness and hiding. */
struct CanvasUnder: Sendable {
  var pigment: RGB
  var wet: Double
  var hiding: Double
}

struct CanvasSample: Sendable {
  var height: Double
  var wet: Double
  var pigment: RGB
  var hiding: Double
  /**
   * Most paint mass (µm·px²) this contact may lift. Many contacts of one batch read the same canvas state, so
   * the pipeline divides the wet paint under the footprint by the batch's contact overlap; without that, the
   * hairs lift paint the canvas does not have and a scrubbed spot grows without bound.
   */
  var pickupCap: Double? = nil
  /**
   * Wet film under the hair (µm) that was there before this stroke began: what the hair rides on and scrapes.
   * The stroke's own fresh paint is left out, or every batch would see the film the batch before it laid and
   * the stroke would print a stripe per batch. Defaults to the wet film at the sample.
   */
  var underFilm: Double? = nil
  /** Wet film under the hair now (µm), this stroke's paint included. Defaults to the wet film at the sample. */
  var hereFilm: Double? = nil
  /**
   * Canvas area one contact's paint spreads over in this batch, px²: its footprint over the batch's contact
   * overlap. A deposit over it is the film this hair lays (the thickness it rides at).
   */
  var spread: Double? = nil
  /**
   * How wet the film at the sample looks to a hair lifting it (media.swift liftWet): loose dust smudges off as if
   * it were wet. Defaults to `wet`.
   */
  var liftWet: Double? = nil
  /** Film under the hair it cannot lift, µm (media.swift filmHold of the binder there). Defaults to FILM_HOLD_UM. */
  var hold: Double? = nil
  /** Paint under the hair (the film it scrapes): colour, wetness and hiding. Defaults to the sample's. */
  var under: CanvasUnder? = nil
}

struct LoadStepResult: Sendable {
  var deposit: Double
  var pickup: Double
}

/**
 * One bristle, one substep: refill the tip from the reservoir, pick wet paint
 * up into the tip, deposit from the tip. Mirrors `bristle_load.wgsl` exactly.
 */
func stepLoad(
  _ state: inout LoadState,
  _ preset: BrushPreset,
  _ capacity: Double,
  _ force: Double,
  _ ds: Double,
  _ canvas: CanvasSample,
  _ mix: (RGB, Double, RGB, Double) -> RGB
) -> LoadStepResult {
  if force <= 0 { return LoadStepResult(deposit: 0, pickup: 0) }
  let f = min(1.5, force)
  let tipCap = capacity * TIP_FRACTION
  let sat = min(1, max(0, state.load / max(state.loadMax, 1e-6)))
  let deficit = max(0, tipCap * tipTarget(sat) - state.tipMass)
  let flow = REFILL_RATE * (FLOW_FLOOR + (1 - FLOW_FLOOR) * pow(sat, 0.75))
  let dm = min(state.load, deficit * flow * ds)
  if dm > 0 {
    let m = mix(state.tip, state.tipMass, state.pigment, dm)
    state.tip = RGB(m[0], m[1], m[2])
    state.tipHiding = (state.tipHiding * state.tipMass + state.hiding * dm) / (state.tipMass + dm)
    state.tipMass += dm
    state.load -= dm
  }
  let free = max(0, tipCap * TIP_OVERFILL - state.tipMass)
  let wetHeight = canvas.height * (canvas.liftWet ?? canvas.wet)
  let fill = min(1, max(0, state.tipMass / tipCap))
  // A loaded tip rides on the wet film that was already there: it lays less
  // of its own paint and scrapes up what stands proud of its path, so a
  // second stroke over wet paint drags it along instead of stacking on it.
  let under = canvas.underFilm ?? wetHeight
  // The film this hair lays now, µm: a hair rides on wet paint thicker than
  // its own film. Relative, so a knife's slab and a sable's glaze behave alike.
  let own = (state.tipMass * preset.depositRate * f * ds) / max(canvas.spread ?? 1, 1e-3)
  let gap = under / (RIDE_K * own + RIDE_MIN_UM)
  let ride = gap / (1 + gap)
  // The hair lifts paint where it is; the wet film ahead only sets what it meets next.
  let lift = max(0, min(wetHeight, canvas.hereFilm ?? wetHeight) - (canvas.hold ?? FILM_HOLD_UM))
  let lifted = preset.pickupRate * (1 + 2 * (1 - fill)) * lift * f * ds
  // Only paint the tip carries can hold it up: an empty brush (blender, rag)
  // sinks into the film and lifts it the ordinary way.
  let scraped = SCRAPE_RATE * ride * fill * under * f * ds
  var pickup = min(lifted + scraped, free, canvas.pickupCap ?? max(wetHeight, under) * 0.5)
  if pickup > 0 {
    // What it lifts looks like the paint it meets; what it scrapes, like the film under it.
    let share = scraped / max(lifted + scraped, 1e-9)
    func take(_ m: Double, _ pig: RGB, _ wet: Double, _ hiding: Double) {
      if m <= 0 { return }
      let c = mix(state.tip, state.tipMass, pig, m)
      state.tip = RGB(c[0], c[1], c[2])
      state.wet = (state.wet * state.tipMass + wet * m) / (state.tipMass + m)
      state.tipHiding = (state.tipHiding * state.tipMass + hiding * m) / (state.tipMass + m)
      state.tipMass += m
    }
    let u = canvas.under ?? CanvasUnder(pigment: canvas.pigment, wet: canvas.wet, hiding: canvas.hiding)
    take(pickup * (1 - share), canvas.pigment, canvas.wet, canvas.hiding)
    take(pickup * share, u.pigment, u.wet, u.hiding)
  } else {
    pickup = 0
  }
  let slide = 1 / (1 + gap * gap)
  let deposit = min(state.tipMass, state.tipMass * preset.depositRate * f * ds * slide)
  state.tipMass -= deposit
  return LoadStepResult(deposit: deposit, pickup: pickup)
}

let BRISTLE_STATE_FLOATS = 12

/**
 * Riding on wet paint (bristle_load.wgsl): a hair whose path holds more wet film from earlier strokes than
 * RIDE_K × the film it lays itself (+ RIDE_MIN_UM) deposits less (slide = 1 / (1 + gap²)) and scrapes the excess
 * up at SCRAPE_RATE, so crossing or reworking wet paint drags it instead of piling it up.
 */
/**
 * Share of a substep's paint transfer that follows the hair's own travel rather than the pointer's
 * (bristle_load.wgsl). Hairs lag and pile up where the brush lands; a hair that barely moves lays little,
 * so touch-downs leave a soft dab instead of a peak.
 */
let HAIR_TRAVEL = 0.7
let RIDE_K = 1.5
let RIDE_MIN_UM = 4.0
let SCRAPE_RATE = 0.75
/*
 * Film the hairs cannot lift: paint held in the canvas tooth, µm. A clean brush or a rag drags wet paint
 * around and wipes it thin, but always leaves a stain, never bare canvas. Loose dust is barely held
 * (media.swift filmHold). `FILM_HOLD_UM` is the global of Stroke/media.swift (re-exported here in the TS).
 */

/** Integral of the contact kernel over a footprint of radius r (matches splat_norm in common.wgsl). */
@inline(__always)
func splatArea(_ r: Double) -> Double {
  1.5707963268 * r * r
}

/**
 * Mean number of contacts that cover a touched pixel within one batch: total footprint area over the area
 * the batch touches (estimated on a 2 px grid). Pickup is shared out by this factor so a batch never lifts
 * more paint than the canvas holds.
 */
func contactOverlap(_ geom: [Float], _ count: Int) -> Double {
  if count == 0 { return 1 }
  var cells = Set<Int32>()
  cells.reserveCapacity(count * 4)
  var area = 0.0
  geom.withUnsafeBufferPointer { g in
    for i in 0..<count {
      let o = i * SPLAT_FLOATS
      let x = Double(g[o])
      let y = Double(g[o + 1])
      let r = Double(g[o + 2])
      area += splatArea(r)
      // JS skips a NaN/infinite splat (its loop bounds compare false); Int() of one would trap.
      if !(x.isFinite && y.isFinite && r.isFinite) { continue }
      let cx0 = Int(floor((x - r) / 2))
      let cx1 = Int(floor((x + r) / 2))
      let cy0 = Int(floor((y - r) / 2))
      let cy1 = Int(floor((y + r) / 2))
      if cy0 > cy1 || cx0 > cx1 { continue }
      for cy in cy0...cy1 {
        for cx in cx0...cx1 {
          // ((cy + 32768) << 16) | (cx + 32768), in JS int32 arithmetic.
          cells.insert(
            (Int32(truncatingIfNeeded: cy + 32768) << 16) | Int32(truncatingIfNeeded: cx + 32768))
        }
      }
    }
  }
  // The 2 px cells overestimate the touched area at footprint edges; 0.8 compensates.
  return max(1, area / (Double(cells.count) * 4 * 0.8))
}

/** Physical ceiling on the film, µm: thicker than 3 mm and oil slumps and cracks. Also a numerical guard. */
/** bristle_load.wgsl: the canvas is read this many tip radii ahead of each hair. */
let LEAD_RADII = 1.25

let MAX_FILM_UM = 3000.0

/** How full the tip film is kept, as a fraction of its capacity, for a reservoir saturation 0..1. */
func tipTarget(_ sat: Double) -> Double {
  TIP_TARGET_MIN + (1 - TIP_TARGET_MIN) * pow(sat, 0.6)
}

/* ------------------------------------------------------------------ */
/* Initial per-bristle paint state                                      */
/* ------------------------------------------------------------------ */

/**
 * Water fraction of hair `i` of an ink brush loaded at `water`: the hairs at the point (round) or along one
 * edge (flat, a corner dipped in ink) are darker, the belly paler. A brush never takes ink evenly either:
 * clumps of hair and single hairs hold denser ink than their neighbours, which is where the dark threads
 * and the uneven tone inside one stroke come from. Clean water stays clean.
 */
private func inkWater(
  _ preset: BrushPreset,
  _ layout: BristleLayout,
  _ i: Int,
  _ size: Double,
  _ water: Double
) -> Double {
  if water >= 1 { return 1 }
  let u = Double(layout.u[i]) / max(size, 1e-3)
  let v = Double(layout.v[i]) / max(size, 1e-3)
  let g = preset.shape == .round ? 2 * jsHypot(u, v) : u + 0.5
  let clump = sin(u * 23.1 + 1.7) * sin(v * 17.3 + 0.4)
  let hair = hash1(Double(i) * 7.13 + 0.5) - 0.5
  let shade = INK_TIP_SHADE * (g - 0.4) + INK_CLUMP * clump + INK_HAIR * hair
  return clamp(water + (1 - water) * shade, 0, 1)
}

/** How much paler the belly of an ink brush is than its point, as a share of the room left to clean water. */
private let INK_TIP_SHADE = 0.8
/** Tone spread between clumps of hair and between single hairs, same units. */
private let INK_CLUMP = 0.25
private let INK_HAIR = 0.45

/** Deterministic hash in [0, 1). */
private func hash1(_ x: Double) -> Double {
  let s = sin(x * 12.9898) * 43758.5453
  return s - floor(s)
}

/** Tip film of a solid stick at the start of a stroke, fraction of the tip's capacity. */
private let SOLID_TIP = 0.5

/**
 * Per-bristle starting pigment and load. Two pigments on one brush are never
 * perfectly mixed: each bristle carries its own ratio (seeded jitter), which
 * is where colour ribbons and streaks in a stroke come from.
 * Layout: 12 floats per bristle — [r, g, b, load, wet, tipMass, hiding, fullLoad, tip r, g, b, tipHiding].
 */
func initialBristleState(
  _ preset: BrushPreset,
  _ size: Double,
  _ load: BrushLoad,
  _ layout: BristleLayout,
  _ model: PigmentModel
) -> [Float] {
  let capacity = brushCapacity(preset, size)
  let reservoir = brushReservoir(preset, size)
  let n = layout.count
  var out = [Float](repeating: 0, count: n * BRISTLE_STATE_FLOATS)
  let prim = pigmentById(load.primary)
  let sec: Pigment? = (load.secondary.map { !$0.isEmpty } ?? false) ? pigmentById(load.secondary!) : nil
  let tipCap = capacity * TIP_FRACTION
  let solid = preset.solid ?? false
  // A stick is not dipped: it always lays its whole body.
  let amount = solid ? 1 : load.amount
  let ink = preset.medium == .ink
  let water = (preset.waterOnly ?? false) ? 1 : clamp(load.water ?? DEFAULT_INK_WATER, 0, 1)
  let hidingGain = preset.hidingGain ?? 1
  for i in 0..<n {
    var pig: RGB = prim.reflectance
    var hiding = prim.hiding
    let mj = Double(layout.mixJitter[i])
    if let sec {
      // Wide, clamped spread: many bristles carry one pigment almost pure, so
      // the stroke shows ribbons of both colours and greens only where they
      // meet on the canvas — not a uniform tube mix.
      let f = min(1, max(0, load.ratio + mj * 2.6))
      pig = model.mix(prim.reflectance, (1 - f) * prim.strength, sec.reflectance, f * sec.strength)
      hiding = prim.hiding * (1 - f) + sec.hiding * f
    }
    // Hairs never load evenly: some carry more paint than others, which is
    // where the ridged, uneven body of a loaded stroke comes from.
    let jitter = (1 + 0.35 * mj) * (preset.loadsPaint ? 1 : 0)
    // A light dip leaves a thin film on the tips (glazes stay transparent); a
    // deep one fills them.
    // A stick's point holds only what rubs off it as it moves: no wet blob to lay at touch-down.
    let tipMass =
      solid
      ? tipCap * SOLID_TIP * jitter
      : min(pow(amount, 1.4) * tipCap * 1.15, tipCap * TIP_OVERFILL) * jitter
    // Paint up the hair grows faster than linearly with how deep the brush was
    // dipped: a light touch to the palette wets only the tips.
    let res = pow(amount, 1.8) * reservoir * jitter
    let o = i * BRISTLE_STATE_FLOATS
    out[o] = Float(pig[0])
    out[o + 1] = Float(pig[1])
    out[o + 2] = Float(pig[2])
    out[o + 3] = Float(res)
    // An ink brush carries ink let down with water (its "wet" is the water fraction), and the tip is
    // dipped darker than the belly: one stroke shades from dark to pale across its width.
    out[o + 4] = Float(ink ? inkWater(preset, layout, i, size, water) : (preset.wetness ?? load.wetness))
    out[o + 5] = Float(tipMass)
    out[o + 6] = Float(hiding * hidingGain)
    out[o + 7] = Float(reservoir)
    out[o + 8] = Float(pig[0])
    out[o + 9] = Float(pig[1])
    out[o + 10] = Float(pig[2])
    out[o + 11] = Float(hiding * hidingGain)
  }
  return out
}

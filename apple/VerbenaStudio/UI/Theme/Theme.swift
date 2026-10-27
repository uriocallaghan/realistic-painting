/**
 * The Linseed design system (packages/app/src/styles.css `:root`) in SwiftUI.
 *
 * Reference: bencho.dev — pure black, translucent glass surfaces, pill
 * controls, 28 pt cards, medium weight with tight tracking, spring motion.
 * Touch first: every target is at least 44 pt. The web's Inter is replaced by
 * the system face (SF Pro), its native counterpart.
 */
import SwiftUI

enum Theme {
  /* colour */
  static let bg = Color.black
  static let glass = Color(white: 16 / 255, opacity: 0.74)
  static let glassStrong = Color(white: 14 / 255, opacity: 0.9)
  static let fill = Color.white.opacity(0.07)
  static let fill2 = Color.white.opacity(0.11)
  static let fill3 = Color.white.opacity(0.16)
  static let hairline = Color.white.opacity(0.08)
  static let text = Color.white
  static let text2 = Color(hex: "#9a9a9a")
  static let text3 = Color(hex: "#5f5f5f")
  static let danger = Color(hex: "#ff5a4e")
  static let focus = Color.white.opacity(0.55)

  /* shape */
  static let rPill: CGFloat = 999
  static let rCard: CGFloat = 28
  static let rTile: CGFloat = 18
  static let rChip: CGFloat = 12

  /* layout */
  static let gap: CGFloat = 12
  static let control: CGFloat = 44
  /** The dock is drawn at 0.9× on the web; its on-screen height. */
  static let dockZoom: CGFloat = 0.9
  static let dockH: CGFloat = 61

  /* motion: --spring cubic-bezier(0.24, 1.34, 0.38, 1) and friends */
  static let spring = Animation.spring(response: 0.36, dampingFraction: 0.72)
  static let springSoft = Animation.spring(response: 0.42, dampingFraction: 0.86)
  static let out = Animation.timingCurve(0.22, 1, 0.36, 1, duration: 0.26)
  static let tFast = 0.16
  static let tMed = 0.26
  static let tSlow = 0.42

  /* type: Inter 500 with tight tracking → SF Pro medium */
  static func font(_ size: CGFloat, weight: Font.Weight = .medium) -> Font {
    .system(size: size, weight: weight)
  }
  static func mono(_ size: CGFloat) -> Font { .system(size: size, design: .monospaced) }
  /** Letter-spacing the web sets in em, in points for a given size. */
  static func tracking(_ size: CGFloat, em: CGFloat = -0.01) -> CGFloat { size * em }
}

extension Color {
  /** `#rgb`, `#rrggbb` or `#rrggbbaa`. */
  init(hex: String) {
    var s = hex.trimmingCharacters(in: .whitespaces)
    if s.hasPrefix("#") { s.removeFirst() }
    if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
    var v: UInt64 = 0
    Scanner(string: s).scanHexInt64(&v)
    let a, r, g, b: Double
    if s.count == 8 {
      r = Double((v >> 24) & 0xff) / 255; g = Double((v >> 16) & 0xff) / 255
      b = Double((v >> 8) & 0xff) / 255; a = Double(v & 0xff) / 255
    } else {
      r = Double((v >> 16) & 0xff) / 255; g = Double((v >> 8) & 0xff) / 255
      b = Double(v & 0xff) / 255; a = 1
    }
    self.init(.sRGB, red: r, green: g, blue: b, opacity: a)
  }
}

/** `--glass` surfaces: translucent black over a strong blur, hairline edge, soft shadow. */
struct GlassBackground<S: Shape>: ViewModifier {
  var shape: S
  var strong = false
  func body(content: Content) -> some View {
    content
      .background {
        shape.fill(.ultraThinMaterial)
          .overlay(shape.fill(strong ? Theme.glassStrong : Theme.glass))
          .overlay(shape.stroke(Theme.hairline, lineWidth: 1))
          .shadow(color: .black.opacity(0.42), radius: 24, y: 18)
          .shadow(color: .black.opacity(0.25), radius: 3, y: 2)
      }
      .environment(\.colorScheme, .dark)
  }
}

extension View {
  func glass<S: Shape>(_ shape: S, strong: Bool = false) -> some View {
    modifier(GlassBackground(shape: shape, strong: strong))
  }
  func glassPill(strong: Bool = false) -> some View { glass(Capsule(), strong: strong) }
  func glassCard(strong: Bool = false) -> some View {
    glass(RoundedRectangle(cornerRadius: Theme.rCard, style: .continuous), strong: strong)
  }
}

/** `.btn` press feedback: scale 0.9 on press with the spring. */
struct PressScale: ButtonStyle {
  var scale: CGFloat = 0.9
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed ? scale : 1)
      .animation(configuration.isPressed ? .easeOut(duration: 0.09) : Theme.spring, value: configuration.isPressed)
  }
}

/* ------------------------------------------------------------ icons */

enum IconElement {
  case path(String, filled: Bool = false)
  case circle(CGFloat, CGFloat, CGFloat, filled: Bool = false)
  case rect(CGFloat, CGFloat, CGFloat, CGFloat, rx: CGFloat, filled: Bool = false)
}

/**
 * A line icon from icons.tsx: 24×24 grid, round caps and joins, stroke 1.7 at
 * 21 pt (`.btn svg`). `lineWidth` is in grid units.
 */
struct Icon: View {
  let name: IconName
  var size: CGFloat = 21
  var lineWidth: CGFloat = 1.7

  init(_ name: IconName, size: CGFloat = 21, lineWidth: CGFloat = 1.7) {
    self.name = name
    self.size = size
    self.lineWidth = lineWidth
  }

  var body: some View {
    Canvas { ctx, sz in
      let s = sz.width / 24
      let t = CGAffineTransform(scaleX: s, y: s)
      let style = StrokeStyle(lineWidth: lineWidth * s, lineCap: .round, lineJoin: .round)
      for el in name.elements {
        switch el {
        case let .path(d, filled):
          let p = SVGPath.parse(d).applying(t)
          if filled { ctx.fill(p, with: .foreground) } else { ctx.stroke(p, with: .foreground, style: style) }
        case let .circle(cx, cy, r, filled):
          let p = Path(ellipseIn: CGRect(x: cx - r, y: cy - r, width: 2 * r, height: 2 * r)).applying(t)
          if filled { ctx.fill(p, with: .foreground) } else { ctx.stroke(p, with: .foreground, style: style) }
        case let .rect(x, y, w, h, rx, filled):
          let p = Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: rx).applying(t)
          if filled { ctx.fill(p, with: .foreground) } else { ctx.stroke(p, with: .foreground, style: style) }
        }
      }
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

/** Parses SVG path data (M L H V C S Q T A Z, absolute and relative) into a Path. */
enum SVGPath {
  private static var cache: [String: Path] = [:]

  static func parse(_ d: String) -> Path {
    if let p = cache[d] { return p }
    var path = Path()
    var tokens = Tokenizer(d)
    var cur = CGPoint.zero, start = CGPoint.zero, lastCtrl: CGPoint? = nil
    var cmd: Character = "M"
    while let next = tokens.peekCommand() ?? (tokens.hasNumber ? cmd : nil) {
      if tokens.peekCommand() != nil { tokens.consumeCommand() }
      cmd = next
      let rel = cmd.isLowercase
      let base = rel ? cur : .zero
      func pt() -> CGPoint {
        let x = tokens.number(), y = tokens.number()
        return CGPoint(x: base.x + x, y: base.y + y)
      }
      switch cmd.uppercased().first! {
      case "M":
        cur = pt(); start = cur; path.move(to: cur); lastCtrl = nil
        cmd = rel ? "l" : "L"  // subsequent pairs are line-tos
      case "L": cur = pt(); path.addLine(to: cur); lastCtrl = nil
      case "H": let x = tokens.number(); cur.x = rel ? cur.x + x : x; path.addLine(to: cur); lastCtrl = nil
      case "V": let y = tokens.number(); cur.y = rel ? cur.y + y : y; path.addLine(to: cur); lastCtrl = nil
      case "C":
        let c1 = pt(), c2 = pt(), p = pt()
        path.addCurve(to: p, control1: c1, control2: c2); lastCtrl = c2; cur = p
      case "S":
        let c1 = lastCtrl.map { CGPoint(x: 2 * cur.x - $0.x, y: 2 * cur.y - $0.y) } ?? cur
        let c2 = pt(), p = pt()
        path.addCurve(to: p, control1: c1, control2: c2); lastCtrl = c2; cur = p
      case "Q":
        let c = pt(), p = pt()
        path.addQuadCurve(to: p, control: c); lastCtrl = c; cur = p
      case "T":
        let c = lastCtrl.map { CGPoint(x: 2 * cur.x - $0.x, y: 2 * cur.y - $0.y) } ?? cur
        let p = pt()
        path.addQuadCurve(to: p, control: c); lastCtrl = c; cur = p
      case "A":
        let rx = tokens.number(), ry = tokens.number(), rot = tokens.number()
        let large = tokens.flag(), sweep = tokens.flag()
        let p = pt()
        addArc(&path, from: cur, to: p, rx: rx, ry: ry, rotation: rot, large: large, sweep: sweep)
        cur = p; lastCtrl = nil
      case "Z":
        path.closeSubpath(); cur = start; lastCtrl = nil
      default:
        return path
      }
    }
    cache[d] = path
    return path
  }

  /** SVG endpoint arc → centre parameterisation → cubic segments. */
  private static func addArc(
    _ path: inout Path, from p0: CGPoint, to p1: CGPoint, rx rxIn: CGFloat, ry ryIn: CGFloat,
    rotation: CGFloat, large: Bool, sweep: Bool
  ) {
    var rx = abs(rxIn), ry = abs(ryIn)
    if rx == 0 || ry == 0 { path.addLine(to: p1); return }
    let phi = rotation * .pi / 180, cp = cos(phi), sp = sin(phi)
    let dx = (p0.x - p1.x) / 2, dy = (p0.y - p1.y) / 2
    let x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy
    let lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
    if lambda > 1 { rx *= sqrt(lambda); ry *= sqrt(lambda) }
    let num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1
    let den = rx * rx * y1 * y1 + ry * ry * x1 * x1
    var k = sqrt(max(0, num / den))
    if large == sweep { k = -k }
    let cxp = k * rx * y1 / ry, cyp = -k * ry * x1 / rx
    let cx = cp * cxp - sp * cyp + (p0.x + p1.x) / 2
    let cy = sp * cxp + cp * cyp + (p0.y + p1.y) / 2
    func ang(_ ux: CGFloat, _ uy: CGFloat, _ vx: CGFloat, _ vy: CGFloat) -> CGFloat {
      let a = atan2(ux * vy - uy * vx, ux * vx + uy * vy)
      return a
    }
    let t1 = ang(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry)
    var dt = ang((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry)
    if !sweep && dt > 0 { dt -= 2 * .pi } else if sweep && dt < 0 { dt += 2 * .pi }
    let segs = max(1, Int(ceil(abs(dt) / (.pi / 2))))
    let delta = dt / CGFloat(segs)
    let kk = 4 / 3 * tan(delta / 4)
    var t = t1
    func point(_ a: CGFloat) -> CGPoint {
      CGPoint(x: cx + rx * cos(a) * cp - ry * sin(a) * sp, y: cy + rx * cos(a) * sp + ry * sin(a) * cp)
    }
    func deriv(_ a: CGFloat) -> CGPoint {
      CGPoint(x: -rx * sin(a) * cp - ry * cos(a) * sp, y: -rx * sin(a) * sp + ry * cos(a) * cp)
    }
    for _ in 0..<segs {
      let a0 = t, a1 = t + delta
      let q0 = point(a0), q1 = point(a1), d0 = deriv(a0), d1 = deriv(a1)
      path.addCurve(
        to: q1, control1: CGPoint(x: q0.x + kk * d0.x, y: q0.y + kk * d0.y),
        control2: CGPoint(x: q1.x - kk * d1.x, y: q1.y - kk * d1.y))
      t = a1
    }
  }

  private struct Tokenizer {
    let chars: [Character]
    var i = 0
    init(_ s: String) { chars = Array(s) }

    mutating func skip() {
      while i < chars.count, chars[i] == " " || chars[i] == "," || chars[i] == "\n" || chars[i] == "\t" { i += 1 }
    }
    mutating func peekCommand() -> Character? {
      skip()
      guard i < chars.count, chars[i].isLetter, chars[i] != "e", chars[i] != "E" else { return nil }
      return chars[i]
    }
    mutating func consumeCommand() { i += 1 }
    var hasNumber: Bool {
      mutating get {
        skip()
        guard i < chars.count else { return false }
        let c = chars[i]
        return c.isNumber || c == "-" || c == "." || c == "+"
      }
    }
    mutating func flag() -> Bool {
      skip()
      guard i < chars.count else { return false }
      let v = chars[i] == "1"
      i += 1
      return v
    }
    mutating func number() -> CGFloat {
      skip()
      var s = ""
      var seenDot = false, seenExp = false
      if i < chars.count, chars[i] == "-" || chars[i] == "+" { s.append(chars[i]); i += 1 }
      while i < chars.count {
        let c = chars[i]
        if c.isNumber { s.append(c) }
        else if c == "." && !seenDot && !seenExp { seenDot = true; s.append(c) }
        else if (c == "e" || c == "E") && !seenExp {
          seenExp = true; s.append(c)
          if i + 1 < chars.count, chars[i + 1] == "-" || chars[i + 1] == "+" { i += 1; s.append(chars[i]) }
        } else { break }
        i += 1
      }
      return CGFloat(Double(s) ?? 0)
    }
  }
}

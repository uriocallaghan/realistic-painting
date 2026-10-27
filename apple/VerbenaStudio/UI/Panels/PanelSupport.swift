/**
 * Small helpers shared by the panels: re-rendering on engine changes (the
 * `useEffect(() => engine.on('change', …))` of the React components), line
 * glyphs that are not in icons.tsx, RGBA pixels → images, and the
 * `matchMedia` questions the components ask (hover, coarse pointer).
 */
import SwiftUI

#if os(iOS)
  import UIKit
#else
  import AppKit
#endif

/** `matchMedia('(pointer: coarse)')`: a touch screen. */
let PANEL_TOUCH: Bool = {
  #if os(iOS)
    return true
  #else
    return false
  #endif
}()

/** `matchMedia('(hover: hover) and (pointer: fine)')`: mouse or trackpad. */
let PANEL_DESKTOP: Bool = !PANEL_TOUCH

/* ------------------------------------------------------------ engine */

/** Calls `action` on every `engine.on('change')` while the view is on screen. */
struct OnEngineChange: ViewModifier {
  let engine: Engine
  let action: () -> Void
  @State private var off: (() -> Void)?

  func body(content: Content) -> some View {
    content
      .onAppear {
        off?()
        off = engine.on(.change) { action() }
      }
      .onDisappear {
        off?()
        off = nil
      }
  }
}

extension View {
  func onEngineChange(_ engine: Engine, perform action: @escaping () -> Void) -> some View {
    modifier(OnEngineChange(engine: engine, action: action))
  }
}

/* ------------------------------------------------------------ glyphs */

/**
 * A line glyph on the 24×24 grid, drawn like `Icon` but from inline elements
 * (the `Ic` icons of SidePanel.tsx are local to that file on the web).
 */
struct Glyph: View {
  var elements: [IconElement]
  var size: CGFloat = 20
  var lineWidth: CGFloat = 1.6

  var body: some View {
    Canvas { ctx, sz in
      let s = sz.width / 24
      let t = CGAffineTransform(scaleX: s, y: s)
      let style = StrokeStyle(lineWidth: lineWidth * s, lineCap: .round, lineJoin: .round)
      for el in elements {
        let p: Path
        let filled: Bool
        switch el {
        case let .path(d, f):
          p = SVGPath.parse(d).applying(t)
          filled = f
        case let .circle(cx, cy, r, f):
          p = Path(ellipseIn: CGRect(x: cx - r, y: cy - r, width: 2 * r, height: 2 * r)).applying(t)
          filled = f
        case let .rect(x, y, w, h, rx, f):
          p = Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: rx).applying(t)
          filled = f
        }
        if filled { ctx.fill(p, with: .foreground) } else { ctx.stroke(p, with: .foreground, style: style) }
      }
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

/* ------------------------------------------------------------ pixels */

/** Straight-alpha sRGB RGBA bytes (an `ImageData`) as a CGImage. */
func panelCGImage(width: Int, height: Int, data: [UInt8], premultiplied: Bool = false) -> CGImage? {
  guard width > 0, height > 0, data.count >= width * height * 4 else { return nil }
  guard let provider = CGDataProvider(data: Data(data) as CFData) else { return nil }
  let alpha: CGImageAlphaInfo = premultiplied ? .premultipliedLast : .last
  return CGImage(
    width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
    space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGBitmapInfo(rawValue: alpha.rawValue), provider: provider, decode: nil,
    shouldInterpolate: true, intent: .defaultIntent)
}

/** A bundled image of a folder reference (`texture-thumbs/scan-burlap.jpg`), cached. */
@MainActor
enum PanelImages {
  private static var cache: [String: Image] = [:]

  static func bundled(_ name: String, ext: String, folder: String) -> Image? {
    let key = "\(folder)/\(name).\(ext)"
    if let i = cache[key] { return i }
    guard let url = Bundle.main.url(forResource: name, withExtension: ext, subdirectory: folder)
    else { return nil }
    #if os(iOS)
      guard let ui = UIImage(contentsOfFile: url.path) else { return nil }
      let img = Image(uiImage: ui)
    #else
      guard let ns = NSImage(contentsOf: url) else { return nil }
      let img = Image(nsImage: ns)
    #endif
    cache[key] = img
    return img
  }
}

/* ------------------------------------------------------------ colour */

extension Color {
  /** `#rrggbb` of an sRGB colour (what `<input type="color">` gives). */
  var panelHex: String {
    #if os(iOS)
      let c = UIColor(self)
      var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
      c.getRed(&r, green: &g, blue: &b, alpha: &a)
    #else
      let c = NSColor(self).usingColorSpace(.sRGB) ?? NSColor.white
      let r = c.redComponent, g = c.greenComponent, b = c.blueComponent
    #endif
    func h(_ v: CGFloat) -> String {
      String(format: "%02x", Int((min(1, max(0, v)) * 255).rounded()))
    }
    return "#\(h(r))\(h(g))\(h(b))"
  }
}

/* ------------------------------------------------------------ ring */

/**
 * `box-shadow: 0 0 0 2px <gap>, 0 0 0 4px #fff`: a white selection ring
 * outside the shape with a 2 pt gap of the background colour.
 */
struct OuterRing<S: InsettableShape>: View {
  var shape: S
  var gapColor: Color
  var body: some View {
    ZStack {
      shape.inset(by: -2).strokeBorder(gapColor, lineWidth: 2)
      shape.inset(by: -4).strokeBorder(Color.white, lineWidth: 2)
    }
    .allowsHitTesting(false)
  }
}

/* ------------------------------------------------------------ light */

/** `Partial<StudioLight>`: the fields of the lamp a control changes. */
struct PanelLight {
  var azimuth: Double? = nil
  var elevation: Double? = nil
  var intensity: Double? = nil
  var depth: Double? = nil
  var gloss: Double? = nil
  var ao: Double? = nil
  var shadow: Double? = nil
  var weave: Double? = nil
}

extension Engine {
  /** `engine.setLight(patch)` with a partial light. */
  func panelSetLight(_ p: PanelLight) {
    setLight { l in
      if let v = p.azimuth { l.azimuth = v }
      if let v = p.elevation { l.elevation = v }
      if let v = p.intensity { l.intensity = v }
      if let v = p.depth { l.depth = v }
      if let v = p.gloss { l.gloss = v }
      if let v = p.ao { l.ao = v }
      if let v = p.shadow { l.shadow = v }
      if let v = p.weave { l.weave = v }
    }
  }
}

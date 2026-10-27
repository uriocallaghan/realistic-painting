import SwiftUI

struct Hsv: Equatable {
  var h: Double  // 0..360
  var s: Double  // 0..1
  var v: Double  // 0..1
}

func hexToHsv(_ hex: String) -> Hsv {
  let n = studioParseHex(hex)
  let r = Double((n >> 16) & 255) / 255
  let g = Double((n >> 8) & 255) / 255
  let b = Double(n & 255) / 255
  let mx = max(r, g, b)
  let d = mx - min(r, g, b)
  var h = 0.0
  if d > 0 {
    if mx == r { h = ((g - b) / d).truncatingRemainder(dividingBy: 6) }
    else if mx == g { h = (b - r) / d + 2 }
    else { h = (r - g) / d + 4 }
  }
  return Hsv(h: (h * 60 + 360).truncatingRemainder(dividingBy: 360), s: mx == 0 ? 0 : d / mx, v: mx)
}

func hsvToHex(_ c: Hsv) -> String {
  func f(_ k: Double) -> Double {
    let x = (k + c.h / 60).truncatingRemainder(dividingBy: 6)
    return c.v - c.v * c.s * max(0, min(x, 4 - x, 1))
  }
  return "#" + [f(5), f(3), f(1)].map { studioHexByte(Int(jsRound($0 * 255))) }.joined()
}

private func clamp01(_ x: Double) -> Double { min(1, max(0, x)) }

/** The picker's thumb: the colour in a white ring, a little bigger while held. */
private struct Thumb: View {
  var fill: Color
  var active: Bool
  var body: some View {
    Circle()
      .fill(fill)
      .frame(width: 22, height: 22)
      .background(Circle().fill(.white).padding(-3))
      .shadow(color: .black.opacity(0.45), radius: 7, y: 4)
      .scaleEffect(active ? 1.18 : 1)
      .animation(Theme.springMed, value: active)
      .allowsHitTesting(false)
  }
}

/**
 * Repaint one colour of the palette: a saturation/brightness pad, a hue
 * track, the hex code, and the original colour beside the new one.
 */
struct ColourPicker: View {
  var value: String
  var original: String
  var onChange: (String) -> Void
  var onReset: () -> Void
  var onClose: () -> Void

  @State private var hsv: Hsv
  @State private var text: String
  @FocusState private var editingText: Bool
  @State private var padActive = false
  @State private var hueActive = false

  init(value: String, original: String, onChange: @escaping (String) -> Void, onReset: @escaping () -> Void, onClose: @escaping () -> Void) {
    self.value = value
    self.original = original
    self.onChange = onChange
    self.onReset = onReset
    self.onClose = onClose
    _hsv = State(initialValue: hexToHsv(value))
    _text = State(initialValue: value.replacingOccurrences(of: "#", with: ""))
  }

  private var hex: String { hsvToHex(hsv) }

  private func setHsv(_ next: Hsv) {
    hsv = next
    let h = hsvToHex(next)
    if !editingText { text = String(h.dropFirst()) }
    onChange(h)
  }

  var body: some View {
    StudioSheet(placement: .picker, onClose: onClose) {
      EmptyView()
    } content: {
      PickerBody(picker: self)
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Colour")
  }

  /** The body reads the sheet's peek from the environment. */
  private struct PickerBody: View {
    let picker: ColourPicker
    @Environment(\.sheetPeek) private var peek
    @Environment(\.sheetPeeking) private var peeking
    @Environment(\.studioLayout) private var L
    var body: some View { picker.content(peek: peek, peeking: peeking, phone: L.phone) }
  }

  private var changed: Bool { hex.lowercased() != original.lowercased() }

  fileprivate func content(peek: ((Bool) -> Void)?, peeking: Bool, phone: Bool) -> some View {
    let hueColor = Color(hue: hsv.h / 360, saturation: 1, brightness: 1)
    return VStack(spacing: 10) {
      // .sv
      GeometryReader { geo in
        let size = geo.size
        ZStack(alignment: .topLeading) {
          LinearGradient(colors: [.white, hueColor], startPoint: .leading, endPoint: .trailing)
          LinearGradient(colors: [.black, .clear], startPoint: .bottom, endPoint: .top)
        }
        .clipShape(RoundedRectangle(cornerRadius: Theme.rTile, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Theme.rTile, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
        .overlay(alignment: .topLeading) {
          Thumb(fill: Color(hex: hex), active: padActive)
            .position(x: hsv.s * size.width, y: (1 - hsv.v) * size.height)
        }
        .contentShape(Rectangle())
        .gesture(
          DragGesture(minimumDistance: 0)
            .onChanged { g in
              if !padActive { padActive = true; peek?(true) }
              setHsv(Hsv(h: hsv.h, s: clamp01(g.location.x / size.width), v: 1 - clamp01(g.location.y / size.height)))
            }
            .onEnded { _ in padActive = false; peek?(false) })
      }
      .frame(height: 150)
      .opacity(peeking && !padActive ? 0.1 : 1)
      .focusable()
      .focusEffectDisabled()
      .onKeyPress(keys: [.upArrow, .downArrow, .leftArrow, .rightArrow]) { nudge($0, .s) }
      .accessibilityElement()
      .accessibilityLabel("Saturation and brightness")
      .accessibilityValue("saturation \(Int(jsRound(hsv.s * 100)))%, brightness \(Int(jsRound(hsv.v * 100)))%")

      // .huetrack
      GeometryReader { geo in
        let w = geo.size.width
        let stops: [Gradient.Stop] = {
          let full = w + 22
          let a = 11 / full, b = 1 - 11 / full
          let cs: [Color] = [.red, .yellow, .green, .cyan, .blue, Color(red: 1, green: 0, blue: 1), .red]
          return cs.enumerated().map { i, c in .init(color: c, location: a + (b - a) * Double(i) / 6) }
        }()
        ZStack(alignment: .topLeading) {
          // The rainbow runs under the thumb's full travel, so it overhangs by a radius.
          Capsule()
            .fill(LinearGradient(stops: stops, startPoint: .leading, endPoint: .trailing))
            .overlay(Capsule().strokeBorder(Theme.hairline, lineWidth: 1))
            .frame(width: w + 22, height: 22)
            .offset(x: -11)
          Thumb(fill: hueColor, active: hueActive)
            .position(x: hsv.h / 360 * w, y: 11)
        }
        .contentShape(Rectangle().inset(by: -11))
        .gesture(
          DragGesture(minimumDistance: 0)
            .onChanged { g in
              if !hueActive { hueActive = true; peek?(true) }
              setHsv(Hsv(h: clamp01(g.location.x / w) * 360, s: hsv.s, v: hsv.v))
            }
            .onEnded { _ in hueActive = false; peek?(false) })
      }
      .frame(height: 22)
      .padding(.horizontal, 11)
      .opacity(peeking && !hueActive ? 0.1 : 1)
      .focusable()
      .focusEffectDisabled()
      .onKeyPress(keys: [.upArrow, .downArrow, .leftArrow, .rightArrow]) { nudge($0, .h) }
      .accessibilityElement()
      .accessibilityLabel("Hue")
      .accessibilityValue("\(Int(jsRound(hsv.h)))")

      pickrow
        .opacity(peeking ? 0.1 : 1)
    }
    // A phone's full-width sheet gives the pad the same margin its 30 pt corners curve in by; the floating
    // popover keeps the web's 10.
    .padding(phone ? EdgeInsets(top: 8, leading: 16, bottom: 14, trailing: 16) : EdgeInsets(top: 10, leading: 10, bottom: 10, trailing: 10))
  }

  private enum Axis { case h, s }

  private func nudge(_ press: KeyPress, _ axis: Axis) -> KeyPress.Result {
    let step = (press.modifiers.contains(.shift) ? 10.0 : 1.0) * (axis == .h ? 1 : 0.01)
    let dir: Double = press.key == .rightArrow || press.key == .upArrow ? 1 : -1
    var next = hsv
    if axis == .h {
      next.h = min(359.9, max(0, hsv.h + dir * step))
    } else if press.key == .upArrow || press.key == .downArrow {
      // On the pad, up/down move brightness and left/right saturation.
      next.v = min(1, max(0, hsv.v + dir * step))
    } else {
      next.s = min(1, max(0, hsv.s + dir * step))
    }
    setHsv(next)
    return .handled
  }

  private var pickrow: some View {
    let control: CGFloat = 36
    return HStack(spacing: 6) {
      // Before | after, as one pill.
      HStack(spacing: 0) {
        Color(hex: original)
        Color(hex: hex).animation(Theme.fastEase, value: hex)
      }
      .frame(width: 44, height: control)
      .clipShape(Capsule())
      .overlay(Capsule().strokeBorder(Theme.hairline, lineWidth: 1))
      .accessibilityHidden(true)

      HStack(spacing: 2) {
        Text("#").foregroundStyle(Theme.text3)
        TextField("", text: Binding(
          get: { text.uppercased() },
          set: { v in
            let t = String(v.filter { $0.isHexDigit && $0.isASCII }.prefix(6)).lowercased()
            text = t
            if t.count == 6 { setHsv(hexToHsv(t)) }
          }))
          .textFieldStyle(.plain)
          .foregroundStyle(Theme.text)
          .tracking(16 * 0.04)
          .autocorrectionDisabled()
          #if os(iOS)
          .textInputAutocapitalization(.never)
          #endif
          .focused($editingText)
          .onSubmit { editingText = false }
          .accessibilityLabel("Hex colour")
      }
      .font(Theme.mono(16))
      .padding(.horizontal, 10)
      .frame(maxWidth: .infinity, minHeight: control, maxHeight: control)
      .background(Capsule().fill(Theme.fill))
      .overlay(Capsule().strokeBorder(Theme.focus, lineWidth: editingText ? 1.5 : 0))
      .animation(Theme.fastEase, value: editingText)
      .onChange(of: editingText) { _, focused in
        if !focused { text = String(hex.dropFirst()) }
      }

      Button {
        hsv = hexToHsv(original)
        text = original.replacingOccurrences(of: "#", with: "")
        onReset()
      } label: {
        Text("Original")
          .font(Theme.font(13))
          .padding(.horizontal, 12)
          .frame(minWidth: control, minHeight: control, maxHeight: control)
      }
      .buttonStyle(ChromeButtonStyle(label: true))
      .disabled(!changed)

      ChromeIconButton(icon: .close, label: "Close", filled: true, size: control, iconSize: 17, action: onClose)
    }
  }
}

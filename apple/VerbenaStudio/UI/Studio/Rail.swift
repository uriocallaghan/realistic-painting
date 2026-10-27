import SwiftUI

/**
 * A tall pill you drag up and down, Procreate-style. The drag is relative, so
 * touching the slider never makes the value jump; a bubble beside it shows
 * the value while the finger is down.
 */
private struct VSlider<Bubble: View>: View {
  var label: String
  var value: Double
  /** 0..1 position of the value on the track */
  var toPos: (Double) -> Double
  var fromPos: (Double) -> Double
  var onChange: (Double) -> Void
  @ViewBuilder var bubble: (Double) -> Bubble
  var icon: IconName
  var valueText: String
  var height: CGFloat

  @Environment(\.studioLayout) private var L
  @State private var start: (y: CGFloat, pos: Double)? = nil
  @State private var active = false

  var body: some View {
    let t = toPos(value)
    let w: CGFloat = L.phone ? 40 : 44
    let h = height
    ZStack(alignment: .bottom) {
      Capsule().fill(Theme.fill)
      // .fill
      Rectangle()
        .fill(Theme.fill3)
        .frame(height: CGFloat(t) * h)
        .frame(maxHeight: .infinity, alignment: .bottom)
      // .knob: bottom: calc(t% - 3px)
      RoundedRectangle(cornerRadius: 3)
        .fill(.white)
        .frame(width: 28, height: 6)
        .shadow(color: .black.opacity(0.5), radius: 2, y: 1)
        .offset(y: -(CGFloat(t) * h - 3))
      // .glyph
      Icon(icon, size: 18)
        .foregroundStyle(Theme.text2)
        .frame(maxHeight: .infinity, alignment: .top)
        .padding(.top, L.phone ? 7 : 10)
        .allowsHitTesting(false)
    }
    .frame(width: w, height: h)
    .clipShape(Capsule())
    .contentShape(Capsule())
    .scaleEffect(x: active ? 1.12 : 1, y: 1)
    .animation(Theme.springMed, value: active)
    .gesture(
      DragGesture(minimumDistance: 0)
        .onChanged { g in
          if start == nil {
            start = (g.startLocation.y, toPos(value))
            active = true
          }
          guard let s = start else { return }
          let nt = min(1, max(0, s.pos - Double(g.location.y - s.y) / Double(h)))
          onChange(fromPos(nt))
        }
        .onEnded { _ in
          start = nil
          active = false
        }
    )
    .overlay(alignment: .topLeading) {
      if active {
        HStack(spacing: 0) { bubble(value) }
          .font(.system(size: 13, weight: .semibold))
          .monospacedDigit()
          .foregroundStyle(.black)
          .lineLimit(1)
          .fixedSize()
          .padding(.vertical, 6)
          .padding(.horizontal, 12)
          .background(Capsule().fill(.white))
          // left: calc(100% + 14px); top: (1 - t)%; translateY(-50%)
          .alignmentGuide(.top) { d in d.height / 2 - (1 - CGFloat(t)) * h }
          .alignmentGuide(.leading) { _ in -(w + 14) }
          .cssAppear(.fade, Theme.outCurve(Theme.tFast))
          .allowsHitTesting(false)
      }
    }
    .focusable()
    .focusEffectDisabled()
    .onKeyPress(keys: [.upArrow, .rightArrow, .downArrow, .leftArrow]) { press in
      let step = press.modifiers.contains(.shift) ? 0.1 : 0.03
      if press.key == .upArrow || press.key == .rightArrow {
        onChange(fromPos(min(1, t + step)))
      } else {
        onChange(fromPos(max(0, t - step)))
      }
      return .handled
    }
    .accessibilityElement()
    .accessibilityLabel(label)
    .accessibilityValue(valueText)
    .accessibilityAdjustableAction { dir in
      switch dir {
      case .increment: onChange(fromPos(min(1, t + 0.03)))
      case .decrement: onChange(fromPos(max(0, t - 0.03)))
      @unknown default: break
      }
    }
  }
}

/** The five tones of ink, by how far it is let down with water. */
func inkTone(_ water: Double) -> String {
  if water < 0.15 { return "Jiao · scorched" }
  if water < 0.35 { return "Nong · dense" }
  if water < 0.6 { return "Zhong · middle" }
  if water < 0.8 { return "Dan · pale" }
  return "Qing · clear"
}


/** Left rail: vertical sliders for size and paint load, under the off hand. */
struct Rail: View {
  var brush: BrushState
  var preset: BrushPreset
  var setBrush: ((BrushState) -> BrushState) -> Void
  /** screen pt per canvas px, for the true-size preview dot */
  var zoom: Double

  @Environment(\.studioLayout) private var L

  var body: some View {
    let (lo, hi) = preset.sizeBounds
    let logLo = log(lo)
    let logHi = log(hi)
    // Ink brushes carry ink let down with water: how dark is its own control.
    let ink = preset.isInk && !preset.isWaterOnly
    let water = brush.load.water ?? DEFAULT_INK_WATER
    let h = sliderHeight(three: ink)

    VStack(spacing: L.short ? 6 : 10) {
      VSlider(
        label: "Brush size",
        value: brush.size,
        toPos: { v in (log(min(hi, max(lo, v))) - logLo) / (logHi - logLo) },
        fromPos: { t in jsRound(exp(logLo + t * (logHi - logLo))) },
        onChange: { v in setBrush { b in b.size == v ? b : b.with { $0.size = v } } },
        bubble: { v in
          let d = max(4, min(140, v * zoom))
          Circle().fill(.black).frame(width: d, height: d).padding(.trailing, 8)
          Text("\(Int(jsRound(v))) px")
        },
        icon: .size,
        valueText: "\(Int(jsRound(brush.size))) px",
        height: h)
      value("\(Int(jsRound(brush.size)))")
      VSlider(
        label: "Paint on the brush",
        value: brush.load.amount,
        toPos: { v in (v - 0.05) / 0.95 },
        fromPos: { t in jsRound((0.05 + t * 0.95) * 100) / 100 },
        onChange: { v in setBrush { b in b.load.amount == v ? b : b.with { $0.load.amount = v } } },
        bubble: { v in Text("\(Int(jsRound(v * 100))) % paint") },
        icon: .drop,
        valueText: "\(Int(jsRound(brush.load.amount * 100))) %",
        height: h)
      value("\(Int(jsRound(brush.load.amount * 100)))%")
      if ink {
        VSlider(
          label: "Ink or water",
          value: water,
          toPos: { v in 1 - v },
          fromPos: { t in jsRound((1 - t) * 100) / 100 },
          onChange: { v in setBrush { b in b.load.water == v ? b : b.with { $0.load.water = v } } },
          bubble: { v in Text(inkTone(v)) },
          icon: .ink,
          valueText: inkTone(water),
          height: h)
        value("\(Int(jsRound((1 - water) * 100)))%")
      }
    }
    .padding(.vertical, L.phone ? 8 : 10)
    .padding(.horizontal, L.phone ? 5 : 6)
    .glassPill()
    .cssAppear(.fade)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .padding(.leading, L.sal + L.gap)
    .offset(y: L.short ? -6 : 0)
  }

  @ViewBuilder private func value(_ s: String) -> some View {
    if !L.short {
      Text(s)
        .font(Theme.font(11))
        .monospacedDigit()
        .foregroundStyle(Theme.text2)
        .frame(minHeight: 14)
    }
  }

  /** `.vslider` height: clamp() of the viewport height, by layout. */
  private func sliderHeight(three: Bool) -> CGFloat {
    func clamp(_ lo: CGFloat, _ v: CGFloat, _ hi: CGFloat) -> CGFloat { min(hi, max(lo, v)) }
    if L.short { return three ? 52 : 68 }
    if three { return clamp(96, 0.18 * L.vh, 170) }
    if L.phone { return clamp(104, 0.19 * L.vh, 170) }
    return clamp(120, 0.24 * L.vh, 210)
  }
}

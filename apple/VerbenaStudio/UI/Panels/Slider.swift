/**
 * Slider.tsx: a labelled range row — label (with an optional glyph), fat touch
 * track, value. Note: inside this module `Slider` is this row, not SwiftUI's
 * slider (write `SwiftUI.Slider` for that).
 *
 * The CSS grid of `.row` changes with where the row sits (`.row`,
 * `.lookpanel .lightpad .row`, `.layer-pop .row`); parents choose with
 * `.sliderLayout(_:)`.
 */
import SwiftUI

/** The grid of a `.row`. */
struct SliderLayout {
  /** First column (label). */
  var labelWidth: CGFloat = 96
  /** Last column (value). */
  var valueWidth: CGFloat = 64
  var gap: CGFloat = 12
  var minHeight: CGFloat = 44
  /** Visually hide the text label (the glyph stays). */
  var hideText = false
  var valueSize: CGFloat = 14

  /** `.row` */
  static let standard = SliderLayout()
  /** `.lookpanel .lightpad .row`: room for the glyph only. */
  static let lightpad = SliderLayout(
    labelWidth: 18, valueWidth: 38, gap: 8, minHeight: 40, hideText: true, valueSize: 13)
  /** `.layer-pop .row` */
  static let layerPop = SliderLayout(labelWidth: 58, valueWidth: 44, valueSize: 13)
}

private struct SliderLayoutKey: EnvironmentKey {
  static let defaultValue = SliderLayout.standard
}

extension EnvironmentValues {
  var sliderLayout: SliderLayout {
    get { self[SliderLayoutKey.self] }
    set { self[SliderLayoutKey.self] = newValue }
  }
}

extension View {
  func sliderLayout(_ layout: SliderLayout) -> some View { environment(\.sliderLayout, layout) }
}

struct Slider: View {
  var label: String
  var value: Double
  var min: Double
  var max: Double
  var step: Double? = nil
  var format: ((Double) -> String)? = nil
  var onChange: (Double) -> Void
  var icon: IconName? = nil
  var testId: String? = nil

  init(
    label: String, value: Double, min: Double, max: Double, step: Double? = nil,
    format: ((Double) -> String)? = nil, onChange: @escaping (Double) -> Void,
    icon: IconName? = nil, testId: String? = nil
  ) {
    self.label = label
    self.value = value
    self.min = min
    self.max = max
    self.step = step
    self.format = format
    self.onChange = onChange
    self.icon = icon
    self.testId = testId
  }

  @Environment(\.sliderLayout) private var layout
  @Environment(\.sheetPeek) private var peek
  @State private var held = false

  var body: some View {
    let text = format?(value) ?? String(format: "%.2f", value)
    HStack(spacing: layout.gap) {
      HStack(spacing: 0) {
        if let icon {
          Icon(icon, size: 18, lineWidth: 1.6)
        }
        if !layout.hideText {
          Text(label)
            .lineLimit(1)
            .truncationMode(.tail)
        }
      }
      .font(Theme.font(14))
      .tracking(Theme.tracking(14, em: -0.006))
      .foregroundStyle(Theme.text2)
      .frame(width: layout.labelWidth, alignment: .leading)

      RangeTrack(
        value: value, min: min, max: max, step: step ?? 0.01, onChange: onChange,
        onPress: { down in
          held = down
          peek?(down)
        })
        .accessibilityLabel(Text(label))
        .accessibilityValue(Text(text))
        .accessibilityIdentifier(testId ?? "")

      Text(text)
        .font(Theme.font(layout.valueSize))
        .monospacedDigit()
        .foregroundStyle(Theme.text)
        .lineLimit(1)
        // A value wider than its column (100 %, a long unit) spills into the gap instead of being cut to "…".
        .fixedSize()
        .frame(width: layout.valueWidth, alignment: .trailing)
    }
    .frame(minHeight: layout.minHeight)
    .peekFade(held: held)
  }
}

/**
 * `input[type=range]` as styles.css restyles it: a 36 pt hit band, a 6 pt
 * track in `--fill-2`, a 26 pt white thumb with a soft shadow. Pressing the
 * track jumps the thumb under the finger, as the browser does.
 */
struct RangeTrack: View {
  var value: Double
  var min: Double
  var max: Double
  var step: Double = 0.01
  var onChange: (Double) -> Void
  var onPress: (Bool) -> Void = { _ in }

  @State private var pressed = false
  private let thumb: CGFloat = 26

  var body: some View {
    GeometryReader { geo in
      let w = geo.size.width
      let span = Swift.max(1e-9, max - min)
      let t = CGFloat(Swift.min(1, Swift.max(0, (value - min) / span)))
      let x = thumb / 2 + t * Swift.max(0, w - thumb)
      ZStack(alignment: .leading) {
        Capsule()
          .fill(Theme.fill2)
          .frame(height: 6)
        Circle()
          .fill(Color.white)
          .frame(width: thumb, height: thumb)
          .shadow(color: .black.opacity(0.45), radius: 4, y: 2)
          .position(x: x, y: geo.size.height / 2)
      }
      .frame(maxHeight: .infinity)
      .contentShape(Rectangle())
      .gesture(
        DragGesture(minimumDistance: 0)
          .onChanged { g in
            if !pressed {
              pressed = true
              onPress(true)
            }
            let u = Double((g.location.x - thumb / 2) / Swift.max(1, w - thumb))
            var v = min + Swift.min(1, Swift.max(0, u)) * span
            if step > 0 { v = min + ((v - min) / step).rounded() * step }
            v = Swift.min(max, Swift.max(min, v))
            // Float noise of the step grid, as parseFloat of the input's value would round it.
            v = (v * 1e9).rounded() / 1e9
            if v != value { onChange(v) }
          }
          .onEnded { _ in
            pressed = false
            onPress(false)
          })
    }
    .frame(height: 36)
    .accessibilityElement()
    .accessibilityAdjustableAction { dir in
      let s = step > 0 ? step : (max - min) / 100
      switch dir {
      case .increment: onChange(Swift.min(max, value + s))
      case .decrement: onChange(Swift.max(min, value - s))
      @unknown default: break
      }
    }
  }
}

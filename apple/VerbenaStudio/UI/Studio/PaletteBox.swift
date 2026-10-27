import SwiftUI

/** `.pb-pal`: the strip shrinks a little under the finger. */
private struct PalStyle: ButtonStyle {
  var on: Bool
  func makeBody(configuration: Configuration) -> some View {
    PalBody(configuration: configuration, on: on)
  }
}

private struct PalPressedKey: EnvironmentKey { static let defaultValue = false }
private struct PalHoverKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
  fileprivate var palPressed: Bool {
    get { self[PalPressedKey.self] }
    set { self[PalPressedKey.self] = newValue }
  }
  fileprivate var palHover: Bool {
    get { self[PalHoverKey.self] }
    set { self[PalHoverKey.self] = newValue }
  }
}

private struct PalBody: View {
  let configuration: ButtonStyleConfiguration
  let on: Bool
  @State private var hover = false
  var body: some View {
    configuration.label
      .environment(\.palPressed, configuration.isPressed)
      .environment(\.palHover, hover)
      .background(
        RoundedRectangle(cornerRadius: 16, style: .continuous)
          .fill(on ? Theme.fill2 : hover ? Theme.fill : .clear))
      .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
      .animation(Theme.fastEase, value: hover)
      .animation(Theme.fastEase, value: on)
      .onHover { hover = $0 }
  }
}

private struct PalFace: View {
  var pal: Palette
  var on: Bool
  @Environment(\.palPressed) private var pressed
  @Environment(\.palHover) private var hover

  var body: some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack(spacing: 0) {
        ForEach(Array(pal.pigments.enumerated()), id: \.offset) { _, pig in
          Color(hex: pigmentHex(pig)).frame(maxWidth: .infinity)
        }
      }
      .frame(height: 30)
      .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(.white.opacity(0.08), lineWidth: 1))
      .scaleEffect(pressed ? 0.97 : 1)
      .animation(Theme.springMed, value: pressed)
      .accessibilityHidden(true)
      Text(pal.name)
        .font(Theme.font(12))
        .tracking(Theme.tracking(12, em: -0.005))
        .foregroundStyle(on || hover ? Theme.text : Theme.text2)
        .lineLimit(1)
        .truncationMode(.tail)
        .padding(.leading, 2)
    }
    .padding(6)
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/**
 * The palette picker: a tray that rises out of the dock, as wide as the dock, with every palette as a strip of
 * its colours. Picking one loads it into the dock and leaves the tray open to compare; tapping the loaded one
 * closes it.
 */
struct PaletteBox: View {
  var palette: Palette
  var palettes: [Palette]
  var onPick: (String) -> Void
  var onClose: () -> Void

  @Environment(\.dockRect) private var dock
  @Environment(\.studioLayout) private var L
  @State private var gridH: CGFloat = 0

  var body: some View {
    if let dock {
      // The tray runs down behind the dock to its middle, like the tool box.
      let bottom = L.vh - (dock.minY + dock.height / 2)
      let padBottom = dock.height / 2 + 14
      let maxH = min(0.56 * L.vh, 480)
      let shape = UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24, style: .continuous)
      ScrollViewReader { proxy in
        ScrollView {
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 10)], spacing: 6) {
            ForEach(palettes, id: \.id) { pal in
              let on = pal.id == palette.id
              Button {
                on ? onClose() : onPick(pal.id)
              } label: {
                PalFace(pal: pal, on: on)
              }
              .buttonStyle(PalStyle(on: on))
              .id(pal.id)
              .accessibilityLabel(pal.name)
              .accessibilityAddTraits(on ? .isSelected : [])
            }
          }
          .padding(.horizontal, 14)
          .padding(.top, 14)
          .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { gridH = $0 }
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
        .frame(maxHeight: max(1, gridH))
        .onAppear { proxy.scrollTo(palette.id) }
      }
      .padding(.bottom, padBottom)
      .frame(width: dock.width)
      .frame(maxHeight: maxH)
      .background {
        shape.fill(Color(hex: "#0e0e0e"))
          .overlay(shape.strokeBorder(Theme.hairline, lineWidth: 1))
          .shadow(color: .black.opacity(0.42), radius: 24, y: 18)
          .shadow(color: .black.opacity(0.25), radius: 3, y: 2)
      }
      .cssAppear(.rise)
      .accessibilityElement(children: .contain)
      .accessibilityLabel("Palettes")
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
      .padding(.leading, dock.minX)
      .padding(.bottom, bottom)
      .zIndex(18)
    }
  }
}

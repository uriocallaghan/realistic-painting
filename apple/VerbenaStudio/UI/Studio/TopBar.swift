import SwiftUI

/** `.logo`: white disc with the mark; it tilts while the menu is open and shrinks under the finger otherwise. */
private struct LogoStyle: ButtonStyle {
  var open: Bool
  var size: CGFloat
  func makeBody(configuration: Configuration) -> some View {
    let pressed = configuration.isPressed && !open
    configuration.label
      .foregroundStyle(.black)
      .frame(width: size, height: size)
      .background(Circle().fill(.white))
      .contentShape(Circle())
      .rotationEffect(.degrees(open ? -12 : 0))
      .scaleEffect(pressed ? 0.9 : 1)
      .animation(Theme.springMed, value: open)
      .animation(Theme.springMed, value: pressed)
  }
}

/** Top bar: two floating pills. */
struct TopBar: View {
  var title: String
  var strokes: Int
  var canUndo: Bool
  var canRedo: Bool
  var menuOpen: Bool
  var onUndo: () -> Void
  var onRedo: () -> Void
  var onFit: () -> Void
  var onExport: () -> Void
  var onDry: () -> Void
  var onMenu: () -> Void
  var onNew: () -> Void
  var lightOpen: Bool
  var onLight: () -> Void
  /** Native: the title returns to the gallery of works (the logo still opens the menu). */
  var onGallery: (() -> Void)? = nil

  @Environment(\.studioLayout) private var L

  var body: some View {
    HStack(alignment: .top, spacing: L.gap) {
      left
      Spacer(minLength: 0)
      right
    }
    .padding(.top, L.sat + L.gap)
    .padding(.leading, L.sal + L.gap)
    .padding(.trailing, L.sar + L.gap)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .cssAppear(.drop)
  }

  private var divider: some View {
    Rectangle().fill(Theme.hairline).frame(width: 1, height: 22).padding(.horizontal, 4)
  }

  private func group<C: View>(@ViewBuilder _ c: () -> C) -> some View {
    HStack(spacing: 2) { c() }
      .padding(4)
      .glassPill()
  }

  private var left: some View {
    group {
      Button(action: onMenu) {
        Icon(.mark, size: 20)
      }
      .buttonStyle(LogoStyle(open: menuOpen, size: L.control))
      .accessibilityLabel("Menu")
      .accessibilityAddTraits(menuOpen ? .isSelected : [])

      if !L.phone {
        Button(action: onGallery ?? onMenu) {
          VStack(alignment: .leading, spacing: 0) {
            Text(title)
              .font(Theme.font(14))
              .tracking(Theme.tracking(14, em: -0.012))
              .foregroundStyle(Theme.text)
              .lineLimit(1)
              .truncationMode(.tail)
              .frame(maxWidth: 0.34 * L.vw, alignment: .leading)
              .fixedSize(horizontal: false, vertical: true)
            Text("\(strokes) \(strokes == 1 ? "stroke" : "strokes")")
              .tabular()
              .font(Theme.font(12, weight: .regular))
              .foregroundStyle(Theme.text2)
              .lineLimit(1)
          }
          .padding(.leading, 6)
          .padding(.trailing, 14)
          .frame(height: L.control)
          .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .layoutPriority(-1)
        .accessibilityLabel(onGallery != nil ? "Paintings" : "Paintings and settings")
      }

      divider
      ChromeIconButton(icon: .newCanvas, label: "New painting", action: onNew)
        .help("New painting")
      ChromeIconButton(icon: .export, label: "Export PNG", action: onExport)
        .help("Export PNG")
    }
  }

  private var right: some View {
    group {
      ChromeIconButton(icon: .dry, label: "Let the paint dry", action: onDry)
        .help("Let the paint dry (a day passes)")
      if !L.phone { divider }
      ChromeIconButton(icon: .undo, label: "Undo", action: onUndo)
        .disabled(!canUndo)
      ChromeIconButton(icon: .redo, label: "Redo", action: onRedo)
        .disabled(!canRedo)
      if !L.phone {
        divider
        ChromeIconButton(icon: .fit, label: "Fit canvas to screen", action: onFit)
      }
      divider
      ChromeIconButton(icon: .surface, label: "Canvas and light", on: lightOpen, action: onLight)
        .help("Canvas & light: texture, ground, lamp, relief")
    }
  }
}

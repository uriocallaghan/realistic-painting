/**
 * LightDial.tsx: a small lamp you drag around the canvas: angle = azimuth,
 * distance from the centre = how raking the light is.
 */
import SwiftUI

struct LightDial: View {
  let engine: Engine
  var onChange: (() -> Void)? = nil

  @State private var tick = 0
  @State private var dragging = false
  @Environment(\.sheetPeek) private var peek

  private let side: CGFloat = 96

  var body: some View {
    let _ = tick
    let l = engine.light
    let d = (Double.pi / 2 - l.elevation) / (Double.pi / 2 - 0.1)
    let x = 50 + cos(l.azimuth) * d * 42
    let y = 50 - sin(l.azimuth) * d * 42
    ZStack {
      // .dial: radial glow and a hairline edge.
      Circle()
        .fill(
          RadialGradient(
            stops: [
              .init(color: .white.opacity(0.09), location: 0),
              .init(color: .white.opacity(0.02), location: 0.7),
              .init(color: .white.opacity(0.02), location: 1),
            ], center: .center, startRadius: 0, endRadius: side / 2 * sqrt(2)))
        .clipShape(Circle())
      Circle().strokeBorder(Theme.hairline, lineWidth: 1)
      // .ring: inset 18 %.
      Circle()
        .strokeBorder(Color.white.opacity(0.08), lineWidth: 1)
        .padding(side * 0.18)
      sun
        .scaleEffect(dragging ? 1.18 : 1)
        .animation(Theme.spring, value: dragging)
        .position(x: side * x / 100, y: side * y / 100)
    }
    .frame(width: side, height: side)
    .contentShape(Circle())
    .gesture(
      DragGesture(minimumDistance: 0, coordinateSpace: .local)
        .onChanged { g in
          if !dragging {
            dragging = true
            peek?(true)
          }
          update(g.location)
        }
        .onEnded { _ in
          dragging = false
          peek?(false)
        }
    )
    #if os(macOS)
      .onHover { inside in
        if inside { NSCursor.openHand.push() } else { NSCursor.pop() }
      }
    #endif
    .onEngineChange(engine) { tick &+= 1 }
    .peekFade(held: dragging)
    .accessibilityElement()
    .accessibilityLabel(Text("Studio light direction"))
    .accessibilityValue(Text("\(Int((l.azimuth * 180 / .pi).rounded())) degrees"))
    .accessibilityIdentifier("light-dial")
    .accessibilityAdjustableAction { dir in
      let step = (dir == .increment ? 1.0 : -1.0) * .pi / 36
      engine.panelSetLight(PanelLight(azimuth: l.azimuth + step))
      tick &+= 1
      onChange?()
    }
  }

  /** `.dial .sun`: a white core in a warm glow. */
  private var sun: some View {
    Circle()
      .fill(
        RadialGradient(
          stops: [
            .init(color: .white, location: 0),
            .init(color: .white, location: 0.4),
            .init(color: Color(hex: "#ffd66b"), location: 0.7),
            .init(color: Color(hex: "#ffd66b"), location: 1),
          ], center: .center, startRadius: 0, endRadius: 10 * sqrt(2)))
      .frame(width: 20, height: 20)
      .background {
        // box-shadow: 0 0 22px 6px rgba(255, 214, 107, 0.45)
        Circle()
          .fill(Color(red: 1, green: 214 / 255, blue: 107 / 255, opacity: 0.45))
          .frame(width: 32, height: 32)
          .blur(radius: 11)
      }
  }

  private func update(_ p: CGPoint) {
    let dx = Double(p.x - side / 2)
    let dy = Double(p.y - side / 2)
    let d = min(1, hypot(dx, dy) / Double(side / 2))
    // Screen y points down; azimuth π/2 means "from the top".
    let azimuth = atan2(-dy, dx)
    let elevation = Double.pi / 2 - d * (Double.pi / 2 - 0.1)
    engine.panelSetLight(PanelLight(azimuth: azimuth, elevation: elevation))
    tick &+= 1
    onChange?()
  }
}

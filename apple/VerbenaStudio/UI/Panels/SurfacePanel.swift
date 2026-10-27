/**
 * SurfacePanel.tsx — Canvas & light, one short sheet: a look, the lamp, how
 * high the paint stands, then the ground (texture and primer). Everything
 * finer is part of a look, and the format of a painting is chosen when it is
 * created, from the menu.
 *
 * This is the `.lookpanel` body; the Inspector puts it in a `.sheet.side`
 * (`SheetGestures(placement: .side)`, body padding 0 18 20).
 */
import SwiftUI

/** A light without its direction: the part of the lamp a look decides. */
struct Look {
  var elevation: Double
  var intensity: Double
  var depth: Double
  var gloss: Double
  var ao: Double
  var shadow: Double
  var weave: Double
}

/**
 * Ways of looking at the same painting. The lamp's direction is kept (the
 * painter chose it); everything else is part of the look.
 */
let LOOKS: [(id: String, name: String, look: Look, icon: IconName)] = [
  (
    "studio", String(localized: "Studio"),
    Look(
      elevation: DEFAULT_LIGHT.elevation, intensity: 1, depth: 1, gloss: 1, ao: 1, shadow: 1, weave: 1),
    .lookStudio
  ),
  (
    "raking", String(localized: "Raking"),
    Look(elevation: 0.24, intensity: 1.15, depth: 1.3, gloss: 1, ao: 1.1, shadow: 1.5, weave: 1.2),
    .lookRaking
  ),
  (
    "window", String(localized: "Window"),
    Look(elevation: 1.1, intensity: 1, depth: 0.8, gloss: 0.8, ao: 0.9, shadow: 0.6, weave: 0.9),
    .lookWindow
  ),
  (
    "varnish", String(localized: "Varnish"),
    Look(elevation: 0.85, intensity: 1, depth: 1, gloss: 1.9, ao: 1, shadow: 1, weave: 1),
    .lookVarnish
  ),
  (
    "flat", String(localized: "Flat"),
    Look(elevation: .pi / 2, intensity: 1, depth: 0, gloss: 0.4, ao: 0, shadow: 0, weave: 0.3),
    .lookFlat
  ),
]

private func matches(_ l: StudioLight, _ look: Look) -> Bool {
  let pairs: [(Double, Double)] = [
    (l.elevation, look.elevation), (l.intensity, look.intensity), (l.depth, look.depth),
    (l.gloss, look.gloss), (l.ao, look.ao), (l.shadow, look.shadow), (l.weave, look.weave),
  ]
  return pairs.allSatisfy { abs($0.0 - $0.1) < 0.02 }
}

private func pct(_ v: Double) -> String { "\(Int((v * 100).rounded()))%" }
private func deg(_ v: Double) -> String { "\(Int((v * 180 / .pi).rounded()))°" }

struct SurfacePanel: View {
  let engine: Engine

  @State private var tick = 0

  private func set(_ patch: PanelLight) {
    engine.panelSetLight(patch)
    tick &+= 1
  }

  var body: some View {
    let _ = tick
    let l = engine.light
    let current = LOOKS.first { matches(l, $0.look) }

    VStack(alignment: .leading, spacing: 0) {
      LookHead(title: String(localized: "Light"), value: current?.name ?? String(localized: "Custom"))
        .padding(.top, 2)
        .padding(.bottom, 10)
        .peekFade()

      // .looks: a segmented row of the five looks.
      HStack(spacing: 2) {
        ForEach(LOOKS, id: \.id) { x in
          LookButton(icon: x.icon, name: x.name, on: x.id == current?.id) {
            set(
              PanelLight(
                elevation: x.look.elevation, intensity: x.look.intensity, depth: x.look.depth,
                gloss: x.look.gloss, ao: x.look.ao, shadow: x.look.shadow, weave: x.look.weave))
          }
          .accessibilityIdentifier("look-\(x.id)")
        }
      }
      .padding(3)
      .background(Capsule().fill(Theme.fill))
      .peekFade()
      .accessibilityElement(children: .contain)
      .accessibilityLabel(Text("Looks"))

      // .lightpad: the dial beside two sliders.
      HStack(alignment: .center, spacing: 14) {
        LightDial(engine: engine, onChange: { tick &+= 1 })
        VStack(spacing: 0) {
          Slider(
            label: String(localized: "Height"), value: l.elevation, min: 0.08, max: .pi / 2,
            format: deg, onChange: { set(PanelLight(elevation: $0)) }, icon: .elevation,
            testId: "light-height")
          Slider(
            label: String(localized: "Relief"), value: l.depth, min: 0, max: 3,
            format: pct, onChange: { set(PanelLight(depth: $0)) }, icon: .depth,
            testId: "impasto-depth")
        }
        .sliderLayout(.lightpad)
        .frame(maxWidth: .infinity)
      }
      .padding(.top, 14)

      GroundSettings(engine: engine)
    }
    .onEngineChange(engine) { tick &+= 1 }
  }
}

/** `.lookpanel .head`: the section name, its current value on the right. */
struct LookHead: View {
  var title: String
  var value: String
  var body: some View {
    HStack(alignment: .firstTextBaseline) {
      Text(title).foregroundStyle(Theme.text2)
      Spacer(minLength: 8)
      Text(value).foregroundStyle(Theme.text)
    }
    .font(Theme.font(12))
    .tracking(Theme.tracking(12, em: -0.006))
    .lineLimit(1)
  }
}

/** `.look`: one segment of the looks row. */
private struct LookButton: View {
  var icon: IconName
  var name: String
  var on: Bool
  var action: () -> Void
  @State private var hover = false

  var body: some View {
    Button(action: action) {
      Icon(icon, size: 22, lineWidth: 1.5)
        .foregroundStyle(on ? Color.black : (hover ? Theme.text : Theme.text2))
        .frame(maxWidth: .infinity)
        .frame(height: 38)
        .background(Capsule().fill(on ? Color.white : Color.clear))
        .contentShape(Capsule())
    }
    .buttonStyle(PressScale(scale: 0.94))
    .animation(.timingCurve(0.22, 1, 0.36, 1, duration: Theme.tMed), value: on)
    .onHover { hover = $0 }
    .accessibilityLabel(Text(name))
    .accessibilityAddTraits(on ? [.isSelected] : [])
    .help(Text(name))
  }
}

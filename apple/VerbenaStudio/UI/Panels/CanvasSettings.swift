/**
 * CanvasSettings.tsx: the grounds and formats, and `GroundSettings` — the
 * sheet: one of the scanned grounds and its primer colour. The generated
 * grounds are offered when a painting is created, from the menu.
 */
import SwiftUI

/** Photogrammetry scans of real cloth and paper (CC0, Poly Haven and ambientCG). */
let SCANNED: [(id: SubstratePreset, name: String)] = [
  (.scanLinenRaw, String(localized: "Raw linen")),
  (.scanLinenFine, String(localized: "Fine linen")),
  (.scanCanvasHeavy, String(localized: "Heavy canvas")),
  (.scanBurlap, String(localized: "Burlap")),
  (.scanPaper, String(localized: "Oil paper")),
]

/** Generated grounds: clean, seeded weaves. */
let GENERATED: [(id: SubstratePreset, name: String)] = [
  (.linenFine, String(localized: "Fine weave")),
  (.linenMedium, String(localized: "Medium weave")),
  (.cottonCoarse, String(localized: "Coarse cotton")),
  (.juteCoarse, String(localized: "Jute")),
  (.oilPaper, String(localized: "Paper tooth")),
  (.panelSmooth, String(localized: "Smooth panel")),
  (.xuanRaw, String(localized: "Raw xuan")),
  (.xuanSized, String(localized: "Sized xuan")),
]

/** Every ground, scans first (the order of `Object.keys(SUBSTRATE_NAMES)`). */
let SUBSTRATE_ORDER: [SubstratePreset] = (SCANNED + GENERATED).map(\.id)

/** Every ground by name, scans first. */
let SUBSTRATE_NAMES: [SubstratePreset: String] = Dictionary(
  uniqueKeysWithValues: (SCANNED + GENERATED).map { ($0.id, $0.name) })

/** Grounds painters actually prime with: white gesso and a few toned imprimaturas. */
let GROUNDS: [(hex: String, name: String)] = [
  ("#f4f1ea", String(localized: "White gesso")),
  (DEFAULT_GROUND, String(localized: "Primed linen")),
  ("#c8b28c", String(localized: "Raw linen")),
  ("#7d8891", String(localized: "Blue grey")),
  ("#c59a55", String(localized: "Ochre imprimatura")),
  ("#6e5a45", String(localized: "Umber")),
]

struct CanvasFormat: Identifiable, Hashable {
  var id: String
  var name: String
  var ratio: Double
}

let FORMATS: [CanvasFormat] = [
  CanvasFormat(id: "1:1", name: String(localized: "Square"), ratio: 1),
  CanvasFormat(id: "4:5", name: "4:5", ratio: 4.0 / 5),
  CanvasFormat(id: "3:4", name: "3:4", ratio: 3.0 / 4),
  CanvasFormat(id: "2:3", name: "2:3", ratio: 2.0 / 3),
  CanvasFormat(id: "A", name: String(localized: "A paper (1:√2)"), ratio: 1 / 2.0.squareRoot()),
  CanvasFormat(id: "9:16", name: "9:16", ratio: 9.0 / 16),
]

/** Scanned grounds show a lit crop of the real height map, tinted with the ground colour. */
private struct ScanArt: View {
  var id: SubstratePreset
  var ground: String
  var body: some View {
    ZStack {
      Color(hex: ground)
      if let img = PanelImages.bundled(id.rawValue, ext: "jpg", folder: "texture-thumbs") {
        img
          .resizable()
          .scaledToFill()
          .blendMode(.multiply)
      }
    }
    .compositingGroup()
    .accessibilityHidden(true)
  }
}

struct GroundSettings: View {
  let engine: Engine

  @State private var tick = 0

  private func set(substratePreset: SubstratePreset? = nil, ground: String? = nil) {
    engine.setGround(substratePreset: substratePreset, ground: ground)
    tick &+= 1
  }

  var body: some View {
    let _ = tick
    let spec = engine.doc.canvas
    let ground = spec.ground.lowercased()
    let named = GROUNDS.first { $0.hex.lowercased() == ground }

    VStack(alignment: .leading, spacing: 0) {
      LookHead(title: String(localized: "Canvas"), value: SUBSTRATE_NAMES[spec.substratePreset] ?? "")
        .padding(.top, 2)
        .padding(.bottom, 10)
        .peekFade()

      // .tex-row: five chips, square.
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 5), spacing: 6) {
        ForEach(SCANNED, id: \.id) { t in
          TexChip(id: t.id, name: t.name, ground: spec.ground, on: spec.substratePreset == t.id) {
            set(substratePreset: t.id)
          }
        }
      }
      .peekFade()
      .accessibilityElement(children: .contain)
      .accessibilityLabel(Text("Canvas texture"))

      LookHead(title: String(localized: "Ground"), value: named?.name ?? String(localized: "Custom"))
        .padding(.top, 20)
        .padding(.bottom, 10)
        .peekFade()

      // .ground-grid: six primers and any colour.
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 7), spacing: 8) {
        ForEach(GROUNDS, id: \.hex) { g in
          GroundDot(hex: g.hex, name: g.name, on: named?.hex == g.hex) { set(ground: g.hex) }
        }
        CustomGround(hex: spec.ground, on: named == nil) { set(ground: $0) }
      }
      .peekFade()
      .accessibilityElement(children: .contain)
      .accessibilityLabel(Text("Ground colour"))
    }
    .accessibilityIdentifier("canvas-settings")
    .onEngineChange(engine) { tick &+= 1 }
  }
}

/** `.tex-chip` */
private struct TexChip: View {
  var id: SubstratePreset
  var name: String
  var ground: String
  var on: Bool
  var action: () -> Void

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
    Button(action: action) {
      Color.clear
        .aspectRatio(1, contentMode: .fit)
        .overlay(ScanArt(id: id, ground: ground))
        .clipShape(shape)
        .overlay(shape.strokeBorder(Color.white.opacity(on ? 0 : 0.1), lineWidth: 1))
        .overlay { if on { OuterRing(shape: shape, gapColor: Theme.bg) } }
        .contentShape(shape)
    }
    .buttonStyle(PressScale(scale: 0.94))
    .accessibilityLabel(Text(name))
    .accessibilityAddTraits(on ? [.isSelected] : [])
    .accessibilityIdentifier("texture-\(id.rawValue)")
    .help(Text(name))
  }
}

/** `.ground`: a primer swatch. */
private struct GroundDot: View {
  var hex: String
  var name: String
  var on: Bool
  var action: () -> Void

  var body: some View {
    Button(action: action) {
      Circle()
        .fill(Color(hex: hex))
        .aspectRatio(1, contentMode: .fit)
        .overlay(Circle().strokeBorder(Color.white.opacity(on ? 0 : 0.14), lineWidth: 1))
        .overlay { if on { OuterRing(shape: Circle(), gapColor: Theme.bg) } }
        .contentShape(Circle())
    }
    .buttonStyle(PressScale(scale: 0.92))
    .accessibilityLabel(Text(name))
    .accessibilityAddTraits(on ? [.isSelected] : [])
    .help(Text(name))
  }
}

/** `.ground.custom`: a colour wheel over an invisible colour well (the web's `<input type="color">`). */
private struct CustomGround: View {
  var hex: String
  var on: Bool
  var onPick: (String) -> Void

  var body: some View {
    let wheel = AngularGradient(
      colors: ["#e44", "#ec4", "#4c6", "#4ae", "#84e", "#e44"].map { Color(hex: $0) },
      center: .center, startAngle: .degrees(-90), endAngle: .degrees(270))
    ZStack {
      if on {
        Circle().fill(Color(hex: hex))
      } else {
        Circle().fill(wheel)
      }
      ColorPicker(
        selection: Binding(
          get: { Color(hex: hex) },
          set: { onPick($0.panelHex) }),
        supportsOpacity: false
      ) {
        Text("Custom ground colour")
      }
      .labelsHidden()
      .scaleEffect(1.6)
      .opacity(0.011)
    }
    .aspectRatio(1, contentMode: .fit)
    .clipShape(Circle())
    .overlay(Circle().strokeBorder(Color.white.opacity(on ? 0 : 0.14), lineWidth: 1))
    .overlay { if on { OuterRing(shape: Circle(), gapColor: Theme.bg) } }
    .help(Text("Any colour"))
  }
}

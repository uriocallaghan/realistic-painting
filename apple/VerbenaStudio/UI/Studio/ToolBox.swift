import SwiftUI

/**
 * Where each tool's drawing sits in its 60 × 300 mm frame (working end up): `tip` is where the drawing starts,
 * `end` where its head and ferrule end, `w` its widest part, all in mm. The drawings are radiographs, in
 * `Assets.xcassets/Tools`.
 */
struct ToolArtSpec {
  var tip: Double
  var end: Double
  var w: Double
  var trait: String
  var load: (Double, Double, Bool)? = nil
}

let ART: [String: ToolArtSpec] = [
  "hog-flat": .init(tip: 14.2, end: 82, w: 15.4, trait: "Ridged, loaded strokes", load: (14, 43, false)),
  "hog-bright": .init(tip: 36.2, end: 82, w: 16, trait: "Thick dabs, clean edge", load: (36, 48, false)),
  "filbert": .init(tip: 19.2, end: 82, w: 14.6, trait: "Tapered, blended edges", load: (19, 44, false)),
  "round": .init(tip: 24.2, end: 82, w: 11, trait: "Thin to thick with pressure", load: (24, 50, false)),
  "fan": .init(tip: 18.2, end: 82, w: 46, trait: "Fine parallel marks", load: (18, 48, false)),
  "sable-flat": .init(tip: 28.2, end: 82, w: 11.4, trait: "Smooth films and glazes", load: (28, 49, false)),
  "palette-knife": .init(tip: 19, end: 128, w: 18.6, trait: "Spreads thick, scrapes back", load: (19, 70, false)),
  "dry-brush": .init(tip: 18.8, end: 82, w: 21, trait: "Scumbles over the weave", load: (18, 43, false)),
  "rigger": .init(tip: 3.2, end: 82, w: 6.4, trait: "Long, fine lines", load: (3, 52, false)),
  "blender": .init(tip: 22.2, end: 82, w: 21, trait: "Softens, adds no paint"),
  "rag": .init(tip: 8, end: 100, w: 50, trait: "Wipes back to the canvas"),
  "pencil-2h": .init(tip: 15, end: 70, w: 7.2, trait: "Light, crisp lines", load: (15, 24, true)),
  "pencil-hb": .init(tip: 21, end: 70, w: 7.2, trait: "Sketching and hatching", load: (21, 27, true)),
  "pencil-6b": .init(tip: 26.8, end: 70, w: 7.2, trait: "Dark, soft, grainy", load: (26.8, 30, true)),
  "charcoal-pencil": .init(tip: 28.4, end: 70, w: 7.2, trait: "Velvet-matte blacks", load: (28.4, 32, true)),
  "colour-pencil": .init(tip: 23.5, end: 70, w: 7.2, trait: "Waxy layers of colour", load: (23.5, 28, true)),
  "graphite-stick": .init(tip: 18, end: 70, w: 9.5, trait: "Broad tone on the weave", load: (18, 40, true)),
  "oil-pastel": .init(tip: 20, end: 86, w: 11.6, trait: "Creamy, catches the grain", load: (20, 36, true)),
  "soft-oil-pastel": .init(tip: 24, end: 82, w: 13.6, trait: "Buttery, buries the grain", load: (24, 39, true)),
  "pastel-side": .init(tip: 18.4, end: 53.6, w: 11, trait: "Wide, skipping passes", load: (18.4, 53, true)),
  "wax-crayon": .init(tip: 16, end: 70, w: 8.6, trait: "Thin, waxy, grainy", load: (16, 30, true)),
  "oil-bar": .init(tip: 18, end: 80, w: 17.6, trait: "Wet impasto in a stick", load: (18, 41, true)),
  "colour-shaper": .init(tip: 22, end: 82, w: 7.2, trait: "Smudges, adds no colour"),
  "lanzhu-brush": .init(tip: 12, end: 58, w: 9, trait: "Leaves and stems: press, lift, turn", load: (12, 46, false)),
  "goat-brush": .init(tip: 9, end: 70, w: 15, trait: "Wet, full strokes that bloom", load: (9, 59, false)),
  "leaf-vein-brush": .init(tip: 10, end: 50, w: 5.6, trait: "Long, fine, even lines", load: (10, 38, false)),
  "mountain-horse-brush": .init(tip: 14, end: 62, w: 11, trait: "Texture strokes, flying white", load: (14, 50, false)),
  "paibi": .init(tip: 18, end: 72, w: 36.4, trait: "Broad washes, skies and mist", load: (18, 56, false)),
  "water-brush": .init(tip: 12, end: 60, w: 10, trait: "Spreads and softens wet ink"),
]

/** The part of a tool that holds the loaded colour; tools that only move paint stay bare. */
func loadOf(_ id: String) -> Load? {
  guard let l = ART[id]?.load else { return nil }
  return Load(from: l.0, to: l.1, solid: l.2)
}

/** Where a tool's drawing starts in its frame, in mm: the box lines the tools up by their tips. */
func tipOf(_ id: String) -> Double { (ART[id] ?? ART["hog-flat"]!).tip }

/** The current tool laid on its side, its head and ferrule fitted into the dock button. */
func iconLayout(_ id: String) -> (s: Double, left: Double, crop: Double) {
  let a = ART[id] ?? ART["hog-flat"]!
  let s = min(84 / (a.end - a.tip + 4), 44 / a.w)
  let left = (92 - (a.end - a.tip) * s) / 2 - a.tip * s
  let crop = (92 - left) / s  // the button ends there
  return (s, left, crop)
}

/**
 * The tool in hand on the dock's button: its drawing rotated a quarter turn (`.toolicon`), in a 92 × 52
 * frame (68 wide on phones, the handle running off the left).
 */
struct ToolIcon: View {
  var id: String
  var hex: String? = nil
  @Environment(\.studioLayout) private var L

  var body: some View {
    let (s, left, crop) = iconLayout(id)
    let art = toolArt(id, 60 * s, crop, true, loadOf(id))
    let w = 60 * s
    let h = artHeight(60 * s, crop)
    // CSS: left/top place the frame's top-left corner, then rotate(-90deg) about it (transform-origin 0 0), so
    // the drawing lies on its side across x ∈ [left, left + h], y ∈ [top − w, top]. Rotating about the centre
    // inside an h × w box lays out exactly that rectangle, which is then placed at its top-left corner.
    let top = 26 + 30 * s
    Color.clear
      .overlay(alignment: .topLeading) {
        ArtImg(art: art, hex: hex)
          .frame(width: w, height: h)
          .rotationEffect(.degrees(-90))
          .frame(width: h, height: w)
          .offset(x: left + (L.phone ? -24 : 0), y: top - w)
      }
  }
}

private let PAD: Double = 12  // box edge to the first slot
private let SEP: Double = 13  // the hairline between two compartments, with room either side
private let FOOT: Double = 22  // every tool's working end stands this far below the top of its slot, raised or not
private let RISE: Double = 16  // how far the picked tool comes up
private let PILL_H: Double = 36
private let CAPS_H: Double = 48  // the band of collection capsules along the top of the box, clear of the tools
private let MM: Double = 1.3  // pt per mm
private let SHOWN: Double = 72  // mm of each tool that stands above the dock, from its tip: the head and the ferrule

private struct ToolGroup {
  var c: BrushCollection
  var tools: [BrushPreset]
}

/** A collection's tools in their compartments: the ones that lay colour, then the ones that only move it. */
private func groupsOf(_ c: BrushCollection) -> [[BrushPreset]] {
  let tools = BRUSHES.filter { $0.collection == c }
  return [tools.filter { $0.loadsPaint }, tools.filter { !$0.loadsPaint }].filter { !$0.isEmpty }
}

/** Every compartment of every case, end to end, in one row. */
@MainActor private let GROUPS: [ToolGroup] = COLLECTIONS.flatMap { c in
  groupsOf(c.id).map { ToolGroup(c: c.id, tools: $0) }
}
@MainActor private let ORDER: [BrushPreset] = GROUPS.flatMap { $0.tools }

private struct BoxLayout {
  var slot: Double
  var mm: Double
  var shown: Double
  var height: Double
  var crop: Double
  var at: [String: Double]
  var cases: [(c: BrushCollection, from: Double, to: Double)]
  var width: Double
}

/** How the box sits over a dock of this size, and where every slot and case starts along the row. */
@MainActor private func boxLayout(_ dock: CGRect) -> BoxLayout {
  let mm = MM
  let seps = Double(GROUPS.count - 1) * SEP
  // Slots fill the dock's width when every tool fits; otherwise they keep their size and the row scrolls.
  let slot = max(47 * mm, (Double(dock.width) - 2 * PAD - seps) / Double(ORDER.count))
  let shown = FOOT + SHOWN * mm
  let height = shown + Double(dock.height) / 2
  // Of each drawing only what stands above the bottom of the box, raised, can be seen: from the frame's top,
  // that is this much more than the tool's tip.
  let crop = (height - FOOT + RISE) / mm
  var at: [String: Double] = [:]  // slot centre, from the row's left edge
  var cases: [(c: BrushCollection, from: Double, to: Double)] = []
  var x = PAD
  for (i, g) in GROUPS.enumerated() {
    if i > 0 { x += SEP }
    if let last = cases.last, last.c == g.c {
      cases[cases.count - 1].to = x + Double(g.tools.count) * slot
    } else {
      cases.append((g.c, x, x + Double(g.tools.count) * slot))
    }
    for b in g.tools {
      at[b.id] = x + slot / 2
      x += slot
    }
  }
  return BoxLayout(slot: slot, mm: mm, shown: shown, height: height, crop: crop, at: at, cases: cases, width: x + PAD)
}

/**
 * Draws every tool's bitmap for the box ahead of time, while nothing else is happening, so the box opens on
 * finished pictures. The tool in hand comes first. (`usePrewarmTools`: call from a `.task` keyed on the dock size.)
 */
@MainActor func prewarmTools(_ brushId: String, dock: CGRect) async {
  let l = boxLayout(dock)
  try? await Task.sleep(for: .milliseconds(400))
  if Task.isCancelled { return }
  let cur = ORDER.firstIndex { $0.id == brushId } ?? 0
  // Outwards from the tool in hand along the row: the ones beside it are seen first.
  let near = ORDER.enumerated().map { (b: $0.element, d: abs($0.offset - cur)) }.sorted { $0.d < $1.d }
  for (b, _) in near {
    _ = toolArt(b.id, 60 * l.mm, l.crop + tipOf(b.id), false, loadOf(b.id))
    let icon = iconLayout(b.id)
    _ = toolArt(b.id, 60 * icon.s, icon.crop, false, loadOf(b.id))
  }
}

private struct DockRectKey: EnvironmentKey {
  static let defaultValue: CGRect? = nil
}

extension EnvironmentValues {
  /** The dock's box on screen (`useDockRect`), in the studio's coordinate space. */
  var dockRect: CGRect? {
    get { self[DockRectKey.self] }
    set { self[DockRectKey.self] = newValue }
  }
}

/** `.tb-slot`: press lifts the tool 6 pt; the picked one stands 16 pt up. */
private struct SlotStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.environment(\.slotPressed, configuration.isPressed)
  }
}

private struct SlotPressedKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
  fileprivate var slotPressed: Bool {
    get { self[SlotPressedKey.self] }
    set { self[SlotPressedKey.self] = newValue }
  }
}

/** One tool in its slot. */
private struct Slot: View, Equatable {
  var b: BrushPreset
  var on: Bool
  var slot: Double
  var mm: Double
  var crop: Double
  var hex: String?
  var onTap: (String, Bool) -> Void

  static func == (a: Slot, b: Slot) -> Bool {
    a.b.id == b.b.id && a.on == b.on && a.slot == b.slot && a.crop == b.crop && a.hex == b.hex
  }

  var body: some View {
    Button {
      onTap(b.id, on)
    } label: {
      SlotFace(b: b, on: on, slot: slot, mm: mm, crop: crop, hex: hex)
    }
    .buttonStyle(SlotStyle())
    .frame(width: slot)
    .frame(maxHeight: .infinity)
    .accessibilityLabel(b.name)
    .accessibilityAddTraits(on ? .isSelected : [])
    .help("\(b.name): \(ART[b.id]?.trait ?? b.blurb)")
  }
}

private struct SlotFace: View {
  var b: BrushPreset
  var on: Bool
  var slot: Double
  var mm: Double
  var crop: Double
  var hex: String?
  @Environment(\.slotPressed) private var pressed
  @State private var hover = false

  var body: some View {
    let art = toolArt(b.id, 60 * mm, crop, true, loadOf(b.id))
    let shape = UnevenRoundedRectangle(topLeadingRadius: 16, topTrailingRadius: 16, style: .continuous)
    // The slot takes the row's height; the drawing, taller than the box, hangs from the slot's top and is
    // clipped at its bottom. (Let it size the slot and the row would centre it, cutting off the tools' tips.)
    Color.clear
      .background {
        if on {
          shape.fill(LinearGradient(
            colors: [.white.opacity(0.16), .white.opacity(0.03)], startPoint: .top, endPoint: .bottom))
          shape.strokeBorder(.white.opacity(0.2), lineWidth: 1)
        }
      }
      .overlay(alignment: .topLeading) {
        ArtImg(art: art, hex: art.mask != nil ? hex : nil)
          .frame(width: 60 * mm, height: artHeight(60 * mm, crop))
          .opacity(on || hover ? 1 : 0.82)
          .offset(x: (slot - 60 * mm) / 2, y: FOOT - tipOf(b.id) * mm + (on ? -RISE : pressed ? -6 : 0))
          .animation(Theme.springMed, value: on)
          .animation(Theme.springMed, value: pressed)
          .animation(Theme.fastEase, value: hover)
      }
    .frame(width: slot)
    .clipShape(Rectangle())
    .contentShape(Rectangle())
    .onHover { hover = $0 }
  }
}

/**
 * The tool picker: every tool stands in a box behind the dock like pencils in a case, working end up, all the
 * cases (oil, pencils, oil pastel, ink) end to end in one row, a hairline between compartments. The one in hand
 * rises out of its slot and its name floats over the middle of the box. The capsules along the top follow the row
 * as it scrolls, and a tap on one brings its case into view.
 */
struct ToolBox: View {
  var brushId: String
  /** The colour loaded on the brush, shown on every tool that would carry it. */
  var hex: String?
  var onPick: (String) -> Void
  var onClose: () -> Void

  @Environment(\.dockRect) private var dock
  @State private var shownCase: BrushCollection? = nil
  /** While a tapped case scrolls into view, the capsules keep to it. */
  @State private var tapped = Date.distantPast
  @State private var position = ScrollPosition(edge: .leading)
  @State private var clientWidth: Double = 0

  var body: some View {
    if let dock {
      content(dock)
    }
  }

  private var cur: BrushPreset { BRUSHES.first { $0.id == brushId } ?? BRUSHES[0] }

  @ViewBuilder private func content(_ dock: CGRect) -> some View {
    let layout = boxLayout(dock)
    let cur = self.cur
    let shown = shownCase ?? cur.collection
    let top = Double(dock.minY) - layout.shown - CAPS_H
    let trait = ART[cur.id]?.trait ?? cur.blurb
    let onTap: (String, Bool) -> Void = { id, on in on ? onClose() : onPick(id) }

    ZStack(alignment: .top) {
      // .tb-tray: opaque, like the film on a light box.
      let tray = UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24, style: .continuous)
      tray.fill(Color(hex: "#141518"))
        .overlay(tray.strokeBorder(Theme.hairline, lineWidth: 1))
        .shadow(color: .black.opacity(0.42), radius: 24, y: 18)
        .shadow(color: .black.opacity(0.25), radius: 3, y: 2)
        .allowsHitTesting(false)

      // .tb-row
      ScrollView(.horizontal) {
        HStack(spacing: 0) {
          ForEach(Array(GROUPS.enumerated()), id: \.offset) { gi, g in
            if gi > 0 {
              let isCase = GROUPS[gi - 1].c != g.c
              GeometryReader { geo in
                Rectangle()
                  .fill(.white.opacity(isCase ? 0.16 : 0.07))
                  .frame(width: 1)
                  .padding(.top, isCase ? 14 : geo.size.height * 0.4)
                  .frame(maxWidth: .infinity)
              }
              .frame(width: SEP)
              .accessibilityHidden(true)
            }
            HStack(spacing: 0) {
              ForEach(g.tools, id: \.id) { b in
                let on = b.id == cur.id
                Slot(
                  b: b, on: on, slot: layout.slot, mm: layout.mm, crop: layout.crop + tipOf(b.id),
                  hex: hex, onTap: onTap)
              }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(
              "\(COLLECTIONS.first { $0.id == g.c }?.name ?? ""): \(g.tools[0].loadsPaint ? "paint" : "move paint")")
          }
        }
        .padding(.horizontal, PAD)
        .frame(height: layout.height)
      }
      .scrollIndicators(.hidden)
      // Tools that run on past the tray's edge fade out rather than being sliced by it.
      .scrollEdgeFade()
      .scrollPosition($position)
      .onScrollGeometryChange(for: CGRect.self) { g in
        CGRect(x: g.contentOffset.x, y: 0, width: g.containerSize.width, height: g.contentSize.width)
      } action: { _, g in
        clientWidth = g.width
        follow(layout, scrollLeft: g.minX, clientWidth: g.width, scrollWidth: g.height)
      }
      .frame(height: layout.height)
      .padding(.top, CAPS_H)
      .onAppear {
        // Bring the tool in hand into view when the box opens.
        let curX = layout.at[cur.id] ?? 0
        let maxX = max(0, layout.width - Double(dock.width))
        position.scrollTo(x: min(maxX, max(0, curX - Double(dock.width) / 2)))
      }

      // .tb-caps: the cases, a dot on the one holding the tool in hand.
      caps(layout, shown: shown, holds: cur.collection)
        .padding(.top, 6)
        .padding(.horizontal, 10)

      // .toolpill
      HStack(spacing: 8) {
        Text(cur.name).font(Theme.font(14)).tracking(Theme.tracking(14, em: -0.012))
        Text(trait).font(Theme.font(12, weight: .regular)).foregroundStyle(Color(hex: "#b4b4b4"))
      }
      .foregroundStyle(Theme.text)
      .lineLimit(1)
      .fixedSize()
      .padding(.horizontal, 14)
      .frame(height: PILL_H)
      .glassPill()
      .offset(y: -PILL_H - 10)
      .allowsHitTesting(false)
      .accessibilityElement(children: .combine)
    }
    .frame(width: dock.width, height: layout.height + CAPS_H, alignment: .top)
    .cssAppear(.rise)
    .offset(x: dock.minX, y: top)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .zIndex(18)
  }

  private func caps(_ layout: BoxLayout, shown: BrushCollection, holds: BrushCollection) -> some View {
    let row = HStack(spacing: 2) {
      ForEach(0..<COLLECTIONS.count, id: \.self) { i in
        let c = COLLECTIONS[i]
        let on = c.id == shown
        Button {
          go(layout, c.id)
        } label: {
          Text(c.name)
            .font(Theme.font(13))
            .tracking(Theme.tracking(13, em: -0.006))
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 12)
            .frame(minHeight: 30)
            .foregroundStyle(on ? Color.black : Theme.text2)
            .background(Capsule().fill(on ? Color.white : Color.clear))
            .overlay(alignment: .topTrailing) {
              if c.id == holds && !on {
                Circle().fill(Theme.text2).frame(width: 4, height: 4).padding(.top, 7).padding(.trailing, 7)
              }
            }
            .contentShape(Capsule())
            .animation(Theme.outCurve(Theme.tMed), value: on)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
      }
    }
    .padding(3)
    return ViewThatFits(in: .horizontal) {
      row.background(Capsule().fill(.white.opacity(0.06)))
      ScrollView(.horizontal) { row }
        .scrollIndicators(.hidden)
        .background(Capsule().fill(.white.opacity(0.06)))
        .clipShape(Capsule())
    }
  }

  /** The capsules follow the cases as the row scrolls. */
  private func follow(_ layout: BoxLayout, scrollLeft: Double, clientWidth: Double, scrollWidth: Double) {
    if Date() < tapped { return }
    // A probe that runs from the row's left edge to its right edge as it scrolls from start to end, so the
    // first case lights at the start and the last at the end.
    let maxX = scrollWidth - clientWidth
    let probe = scrollLeft + (maxX > 0 ? (scrollLeft / maxX) * clientWidth : clientWidth / 2)
    let c = layout.cases.first { probe < $0.to + SEP / 2 } ?? layout.cases[layout.cases.count - 1]
    if shownCase != c.c { shownCase = c.c }
  }

  private func go(_ layout: BoxLayout, _ c: BrushCollection) {
    guard let k = layout.cases.first(where: { $0.c == c }) else { return }
    tapped = Date().addingTimeInterval(0.7)
    shownCase = c
    let maxX = max(0, layout.width - clientWidth)
    withAnimation(.smooth(duration: 0.45)) { position.scrollTo(x: min(maxX, max(0, k.from - PAD))) }
  }
}

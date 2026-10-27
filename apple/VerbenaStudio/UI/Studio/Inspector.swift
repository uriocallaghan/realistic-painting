import SwiftUI

/** Where a pigment lives, for people: "Riso · 3". */
func colourLabel(_ id: String) -> String {
  guard let pal = paletteOfPigment(id) else { return pigmentById(id).name }
  let i = pal.pigments.firstIndex { $0.id == id } ?? -1
  return "\(pal.name) · \(i + 1)"
}

/** The tool and palette pickers are not sheets: see ToolBox and PaletteBox. */
typealias SheetKind = InspectorKind

private func titles(_ kind: SheetKind) -> (String, String) {
  switch kind {
  case .light: return ("Canvas & light", "")
  default: return ("Paint on the brush", "Two colours stay separate on the hairs and mix on the canvas.")
  }
}

/** `repeating-linear-gradient(45deg, var(--fill) 0 4px, transparent 4px 8px)`: an empty colour. */
private struct Hatch: View {
  var body: some View {
    Canvas { ctx, size in
      // The gradient runs towards the top right; its 4 pt bands lie along the other diagonal, 8 pt a period.
      let w = 4 * sqrt(2.0)
      var k = -size.height
      while k < size.width {
        var p = Path()
        p.move(to: CGPoint(x: k, y: 0))
        p.addLine(to: CGPoint(x: k + w, y: 0))
        p.addLine(to: CGPoint(x: k + w + size.height, y: size.height))
        p.addLine(to: CGPoint(x: k + size.height, y: size.height))
        p.closeSubpath()
        ctx.fill(p, with: .color(Theme.fill))
        k += 2 * w
      }
    }
  }
}

private struct PaintSlot: View {
  var hex: String?
  var title: String
  var sub: String

  var body: some View {
    HStack(spacing: 12) {
      Group {
        if let hex {
          Circle().fill(Color(hex: hex))
        } else {
          Hatch().clipShape(Circle())
        }
      }
      .frame(width: 44, height: 44)
      .overlay(Circle().strokeBorder(.white.opacity(0.16), lineWidth: 1))
      VStack(alignment: .leading, spacing: 0) {
        // SF is wider than the web's face: the name keeps to one line, the detail to two.
        Text(title).font(Theme.font(14)).foregroundStyle(Theme.text)
          .lineLimit(1).minimumScaleFactor(0.85)
        Text(sub).font(Theme.font(12, weight: .regular)).foregroundStyle(Theme.text2)
          .lineLimit(2)
      }
      .multilineTextAlignment(.leading)
      Spacer(minLength: 0)
    }
    .padding(10)
    .frame(maxWidth: .infinity, minHeight: 64, maxHeight: .infinity, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: Theme.rTile, style: .continuous).fill(Theme.fill))
    .contentShape(RoundedRectangle(cornerRadius: Theme.rTile, style: .continuous))
  }
}

struct Inspector: View {
  var kind: SheetKind
  var brush: BrushState
  var setBrush: ((BrushState) -> BrushState) -> Void
  var onMix: () -> Void
  var engine: Engine
  var onClose: () -> Void

  var body: some View {
    let (title, hint) = titles(kind)
    let side = kind == .light
    StudioSheet(placement: side ? .side : .dock, onClose: onClose) {
      SheetHeader(title: title, hint: hint, side: side, onClose: onClose)
    } content: {
      FitScroll {
        VStack(alignment: .leading, spacing: 0) {
          if kind == .paint { paint } else if kind == .light { SurfacePanel(engine: engine) }
        }
        .padding(side ? EdgeInsets(top: 0, leading: 18, bottom: 20, trailing: 18)
                      : EdgeInsets(top: 6, leading: 22, bottom: 22, trailing: 22))
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(title)
  }

  @ViewBuilder private var paint: some View {
    let prim = pigmentById(brush.load.primary)
    let sec = brush.load.secondary.map { pigmentById($0) }
    HStack(spacing: 8) {
      PaintSlot(hex: pigmentHex(prim), title: "First colour", sub: colourLabel(prim.id))
      if let sec {
        Button {
          setBrush { b in b.with { $0.load.secondary = nil } }
        } label: {
          PaintSlot(hex: pigmentHex(sec), title: "Second colour", sub: "\(colourLabel(sec.id)) · tap to remove")
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Remove the second colour")
      } else {
        Button {
          onMix()
          onClose()
        } label: {
          PaintSlot(hex: nil, title: "Add a second colour", sub: "Tap + in the dock, then a colour")
        }
        .buttonStyle(.plain)
      }
    }
    .fixedSize(horizontal: false, vertical: true)
    .padding(.bottom, 8)
    if sec != nil {
      Slider(
        label: "Balance",
        value: brush.load.ratio,
        min: 0,
        max: 1,
        format: { v in "\(Int(jsRound((1 - v) * 100))):\(Int(jsRound(v * 100)))" },
        onChange: { v in setBrush { b in b.with { $0.load.ratio = v } } })
    }
    Slider(
      label: "Amount",
      value: brush.load.amount,
      min: 0.05,
      max: 1,
      format: { v in "\(Int(jsRound(v * 100)))%" },
      onChange: { v in setBrush { b in b.with { $0.load.amount = v } } })
    Slider(
      label: "Wetness",
      value: brush.load.wetness,
      min: 0.1,
      max: 1,
      format: { v in "\(Int(jsRound(v * 100)))%" },
      onChange: { v in setBrush { b in b.with { $0.load.wetness = v } } })
  }
}

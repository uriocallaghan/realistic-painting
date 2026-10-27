// GENERATED from packages/app/src/ui/icons.tsx — line icons on a 24×24 grid.

enum IconName: String, CaseIterable {
  case undo
  case redo
  case menu
  case export
  case drop
  case ink
  case size
  case light
  case palette
  case surface
  case depth
  case gloss
  case shadow
  case occlusion
  case weave
  case elevation
  case lookStudio
  case lookRaking
  case lookWindow
  case lookVarnish
  case lookFlat
  case dry
  case fit
  case trash
  case close
  case plus
  case check
  case newCanvas
  case rename
  case finger
  case lab
  case gestures
  case pulse
  case info
  case back
  case portrait
  case landscape
  case mark
  /** Native only: the gallery of works. */
  case works
}

extension IconName {
  var elements: [IconElement] {
    switch self {
    case .undo: return [.path("M9 14L4 9l5-5"), .path("M4 9h10.5a5.5 5.5 0 0 1 0 11H11")]
    case .redo: return [.path("M15 14l5-5-5-5"), .path("M20 9H9.5a5.5 5.5 0 0 0 0 11H13")]
    case .menu: return [.path("M5 8h14M5 16h14")]
    case .export: return [.path("M12 15V4"), .path("M8 8l4-4 4 4"), .path("M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5")]
    case .drop: return [.path("M12 3.5s6 6.3 6 10.7a6 6 0 0 1-12 0c0-4.4 6-10.7 6-10.7z")]
    case .ink: return [.path("M12 3.5s6 6.3 6 10.7a6 6 0 0 1-12 0c0-4.4 6-10.7 6-10.7z"), .path("M6.6 13.2c1.8-1 3.6 1 5.4 0s3.6 1 5.4 0")]
    case .size: return [.circle(12, 12, 7.5), .circle(12, 12, 2.5)]
    case .light: return [.circle(12, 12, 4), .path("M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4")]
    case .palette: return [.path("M12 3.5c-5 0-8.5 3.6-8.5 8.2 0 4.5 3.6 8.8 8.4 8.8 1.6 0 2.3-.9 2.3-2 0-1.4-1.2-1.9-1.2-3.1 0-1 .8-1.6 1.9-1.6h2.2c2.4 0 3.4-1.6 3.4-3.6 0-3.8-3.8-6.7-8.5-6.7z"), .circle(8, 11, 1.1), .circle(11, 7.5, 1.1), .circle(15.3, 8.2, 1.1)]
    case .surface: return [.circle(12, 12, 4), .path("M12 3v1M12 20v1M3 12h1M20 12h1"), .path("m18.364 5.636-.707.707M6.343 17.657l-.707.707M5.636 5.636l.707.707M17.657 17.657l.707.707")]
    case .depth: return [.path("M3 18l5-8 3.5 4.5L15 8l6 10z")]
    case .gloss: return [.path("M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z"), .path("M19 16.5c.2 1.3.9 2 2.2 2.2-1.3.2-2 .9-2.2 2.2-.2-1.3-.9-2-2.2-2.2 1.3-.2 2-.9 2.2-2.2z")]
    case .shadow: return [.circle(9, 10, 5), .path("M12.5 13.5L19 20M13.8 9.8L21 17M10 14.8l5.5 5.7")]
    case .occlusion: return [.path("M3 18c3 0 4-9 9-9s6 9 9 9"), .path("M8.5 18c1-2.5 2-4 3.5-4s2.5 1.5 3.5 4")]
    case .weave: return [.path("M4 7h16M4 12h16M4 17h16M7 4v16M12 4v16M17 4v16")]
    case .elevation: return [.path("M3 20h18"), .path("M5 20A14 14 0 0 1 17 8"), .circle(18.5, 6.5, 2)]
    case .lookStudio: return [.circle(7, 6.5, 2.2), .path("M8.6 8.2L13 13"), .path("M3 20c2.5-3 4-4.5 6-4.5s3 2 5 2 3.5-3 7-3")]
    case .lookRaking: return [.circle(3.8, 13, 2), .path("M6 13.5l5 1.5"), .path("M3 20c2-2.5 3.5-4 5.5-4s3 2 5 2 3.5-3.5 7.5-3.5"), .path("M13.5 18.5l2.5-1.2")]
    case .lookWindow: return [.rect(8, 2.5, 8, 8, rx: 1), .path("M12 2.5v8M8 6.5h8"), .path("M3 20c2.5-2.5 4-3.5 6-3.5s3 1.5 5 1.5 3.5-2.5 7-2.5")]
    case .lookVarnish: return [.rect(3.5, 4.5, 17, 15, rx: 2), .path("M7 15l8-8M10 16l6-6")]
    case .lookFlat: return [.rect(3.5, 4.5, 17, 15, rx: 2), .path("M3.5 12h17")]
    case .dry: return [.path("M12 3.5s6 6.3 6 10.7a6 6 0 0 1-12 0c0-4.4 6-10.7 6-10.7z"), .path("M9.5 14.5l2 2 3.5-4")]
    case .fit: return [.path("M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4")]
    case .trash: return [.path("M5 7h14M10 11v6M14 11v6M6.5 7l1 12.5h9l1-12.5M9 7V4.5h6V7")]
    case .close: return [.path("M7 7l10 10M17 7L7 17")]
    case .plus: return [.path("M12 6v12M6 12h12")]
    case .check: return [.path("M5 12.5l4.5 4.5L19 7.5")]
    case .works: return [.rect(4, 4, 7, 7, rx: 1.5), .rect(13, 4, 7, 7, rx: 1.5), .rect(4, 13, 7, 7, rx: 1.5), .rect(13, 13, 7, 7, rx: 1.5)]
    case .newCanvas: return [.rect(4, 3.5, 16, 17, rx: 2), .path("M12 8.5v7M8.5 12h7")]
    case .rename: return [.path("M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"), .path("M13.5 6.5l4 4")]
    case .finger: return [.path("M9 12V5.5a1.75 1.75 0 0 1 3.5 0V11"), .path("M12.5 10.5a1.75 1.75 0 0 1 3.5 0v1a1.75 1.75 0 0 1 3.5 0V15a6 6 0 0 1-6 6h-1.2a6 6 0 0 1-4.9-2.6L4.6 15a1.8 1.8 0 0 1 2.8-2.2L9 14.5")]
    case .lab: return [.path("M9.5 3.5h5M10.5 3.5v5.5L5 18.5a1.4 1.4 0 0 0 1.2 2h11.6a1.4 1.4 0 0 0 1.2-2L13.5 9V3.5"), .path("M7.5 14.5h9")]
    case .gestures: return [.circle(8, 9, 3), .circle(16, 15, 3), .path("M10.5 6.5l3-3M13.5 17.5l-3 3")]
    case .pulse: return [.path("M3 12h4l2.5-6 5 12 2.5-6h4")]
    case .info: return [.circle(12, 12, 8.5), .path("M12 11v5.5M12 7.5v.5")]
    case .back: return [.path("M14.5 6l-6 6 6 6")]
    case .portrait: return [.rect(7, 3.5, 10, 17, rx: 2)]
    case .landscape: return [.rect(3.5, 7, 17, 10, rx: 2)]
    case .mark: return [.path("M4 15.5c2.5-3.6 5.6-6.3 9.4-7.8 2.2-.9 4.4-1.2 6.6-.9-1.6 1.4-2.6 3-3.4 4.8-1.3 3-4.4 5.3-8.4 5.6-1.6.1-3 0-4.2-1.7z", filled: true)]
    }
  }
}

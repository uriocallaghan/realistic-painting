/**
 * The gallery of works: every painting the user has made, newest first.
 *
 * The studio's design system (bencho.dev): pure black, glass cards with a
 * 28 pt radius, SF Pro medium with tight tracking, spring motion. Two columns
 * on iPhone, three to five on iPad, as many as the window holds on the Mac.
 *
 * Zoom transition: set `.environment(\.galleryZoomNamespace, ns)` on the
 * gallery and `.galleryZoomDestination(id:in:)` on the studio pushed for that
 * id; each card is the zoom's source.
 */
import SwiftUI

/* ------------------------------------------------------------ zoom transition */

private struct GalleryZoomNamespaceKey: EnvironmentKey {
  static let defaultValue: Namespace.ID? = nil
}

extension EnvironmentValues {
  /** The namespace the gallery's cards register as zoom sources in (iOS). */
  var galleryZoomNamespace: Namespace.ID? {
    get { self[GalleryZoomNamespaceKey.self] }
    set { self[GalleryZoomNamespaceKey.self] = newValue }
  }
}

extension View {
  /** On the studio view pushed for painting `id`: zoom out of its gallery card (iOS); no-op elsewhere. */
  @ViewBuilder
  func galleryZoomDestination(id: String, in ns: Namespace.ID?) -> some View {
    #if os(iOS)
    if let ns { self.navigationTransition(.zoom(sourceID: id, in: ns)) } else { self }
    #else
    self
    #endif
  }

  @ViewBuilder
  fileprivate func galleryZoomSource(id: String, in ns: Namespace.ID?) -> some View {
    #if os(iOS)
    if let ns {
      self.matchedTransitionSource(id: id, in: ns) { src in
        src.background(.black).clipShape(RoundedRectangle(cornerRadius: Theme.rCard, style: .continuous))
      }
    } else {
      self
    }
    #else
    self
    #endif
  }
}

/* ------------------------------------------------------------ gallery */

enum GallerySort: String, CaseIterable {
  case recent, name
  var label: String { self == .recent ? "Recent" : "Name" }
}

struct GalleryView: View {
  let library: LibraryModel
  let onOpen: (String) -> Void
  let onNew: () -> Void

  init(library: LibraryModel, onOpen: @escaping (String) -> Void, onNew: @escaping () -> Void) {
    self.library = library
    self.onOpen = onOpen
    self.onNew = onNew
  }

  @Environment(\.galleryZoomNamespace) private var zoomNS
  @AppStorage("verbena.gallery.sort") private var sort: GallerySort = .recent
  @State private var query = ""
  @State private var hovered: String?
  @FocusState private var focused: String?
  @State private var renaming: DocumentSummary?
  @State private var renameText = ""

  private var shown: [DocumentSummary] {
    let q = query.trimmingCharacters(in: .whitespaces)
    let docs = q.isEmpty ? library.documents : library.documents.filter { $0.title.localizedCaseInsensitiveContains(q) }
    switch sort {
    case .recent: return docs.sorted { $0.modifiedAt > $1.modifiedAt }
    case .name:
      return docs.sorted {
        let o = $0.title.localizedStandardCompare($1.title)
        return o == .orderedSame ? $0.modifiedAt > $1.modifiedAt : o == .orderedAscending
      }
    }
  }

  var body: some View {
    GeometryReader { geo in
      let m = Metrics(width: geo.size.width)
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          header(m)
          controls(m)
            .padding(.top, m.phone ? 18 : 24)
            .padding(.bottom, m.phone ? 18 : 28)
          content(m)
        }
        .padding(.horizontal, m.gutter)
        .padding(.top, m.phone ? 12 : 28)
        .padding(.bottom, 48)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .scrollIndicators(.hidden)
      .scrollDismissesKeyboard(.interactively)
    }
    .background(Theme.bg.ignoresSafeArea())
    .foregroundStyle(Theme.text)
    .environment(\.colorScheme, .dark)
    #if os(iOS)
    .toolbar(.hidden, for: .navigationBar)
    #endif
    #if os(macOS)
    .onDeleteCommand { deleteKey() }
    #else
    .onKeyPress(keys: [.delete, .deleteForward]) { _ in deleteKey() ? .handled : .ignored }
    #endif
    // `presenting:` hands each button the painting it was opened for: dismissing clears `renaming` /
    // `pendingDeletion` before a button's action runs, so reading them there would find nil and do nothing.
    .alert("Rename painting", isPresented: renamingBinding, presenting: renaming) { doc in
      TextField("Title", text: $renameText)
        .autocorrectionDisabled()  // a title is a name: autocorrect would "fix" it on Rename
      Button("Cancel", role: .cancel) {}
      Button("Rename") {
        let title = renameText
        Task { await library.rename(doc.id, to: title) }
      }
      .keyboardShortcut(.defaultAction)
    }
    .confirmationDialog(
      "Delete “\(library.pendingDeletion?.title ?? "")”?",
      isPresented: deletionBinding, titleVisibility: .visible, presenting: library.pendingDeletion
    ) { doc in
      Button("Delete", role: .destructive) { Task { await library.delete(doc.id) } }
      Button("Cancel", role: .cancel) {}
    } message: { _ in
      Text(library.iCloudStatus == .off
        ? "The painting will be removed from this device. This can’t be undone."
        : "The painting will be removed from iCloud and all your devices. This can’t be undone.")
    }
    .alert("Something went wrong", isPresented: errorBinding) {
      Button("OK", role: .cancel) { library.lastError = nil }
    } message: {
      Text(library.lastError ?? "")
    }
  }

  /* ---------------------------------------------------------- layout */

  private struct Metrics {
    let width: CGFloat
    var phone: Bool { width < 700 }
    var gutter: CGFloat { phone ? 16 : 32 }
    var gap: CGFloat { phone ? 12 : 20 }
    var columns: Int {
      let inner = width - 2 * gutter
      #if os(macOS)
      return max(2, Int((inner + gap) / (210 + gap)))
      #else
      if phone { return 2 }
      return min(5, max(3, Int((inner + gap) / (220 + gap))))
      #endif
    }
    var titleSize: CGFloat { phone ? 34 : 44 }
  }

  /* ---------------------------------------------------------- header */

  private func header(_ m: Metrics) -> some View {
    HStack(alignment: .center, spacing: 12) {
      VStack(alignment: .leading, spacing: 4) {
        Text("Verbena Studio")
          .font(.system(size: m.titleSize, weight: .semibold))
          .tracking(Theme.tracking(m.titleSize, em: -0.03))
          .lineLimit(1)
          .minimumScaleFactor(0.7)
        Text(countLabel)
          .font(Theme.font(m.phone ? 14 : 15))
          .tracking(Theme.tracking(15))
          .foregroundStyle(Theme.text2)
          .contentTransition(.numericText())
          .animation(Theme.springSoft, value: library.documents.count)
      }
      Spacer(minLength: 0)
      CloudChip(status: library.iCloudStatus)
    }
  }

  private var countLabel: String {
    if !library.isLoaded { return "Opening your studio…" }
    let n = library.documents.count
    return n == 1 ? "1 painting" : "\(n.formatted()) paintings"
  }

  private func controls(_ m: Metrics) -> some View {
    HStack(spacing: 10) {
      SearchField(text: $query)
        .frame(maxWidth: m.phone ? .infinity : 360)
      if !m.phone { Spacer(minLength: 0) }
      SortControl(sort: $sort)
    }
  }

  /* ---------------------------------------------------------- content */

  @ViewBuilder
  private func content(_ m: Metrics) -> some View {
    let docs = shown
    let searching = !query.trimmingCharacters(in: .whitespaces).isEmpty
    if library.isLoaded && library.documents.isEmpty {
      EmptyGallery(status: library.iCloudStatus, phone: m.phone, onNew: onNew)
        .transition(.opacity.combined(with: .scale(scale: 0.96)))
    } else {
      let cols = Array(repeating: GridItem(.flexible(), spacing: m.gap, alignment: .top), count: m.columns)
      LazyVGrid(columns: cols, alignment: .leading, spacing: m.gap) {
        if !searching {
          NewPaintingCard(phone: m.phone, onNew: onNew)
            .transition(.opacity.combined(with: .scale(scale: 0.92)))
        }
        ForEach(docs) { doc in
          card(doc)
            .transition(.opacity.combined(with: .scale(scale: 0.92)))
        }
      }
      .animation(Theme.springSoft, value: docs.map(\.id))
      .animation(Theme.springSoft, value: searching)
      if searching && docs.isEmpty {
        Text("No paintings match “\(query.trimmingCharacters(in: .whitespaces))”")
          .font(Theme.font(15))
          .foregroundStyle(Theme.text2)
          .frame(maxWidth: .infinity)
          .padding(.top, 48)
      }
    }
  }

  private func card(_ doc: DocumentSummary) -> some View {
    Button { onOpen(doc.id) } label: {
      PaintingCard(doc: doc, highlighted: hovered == doc.id, focused: focused == doc.id)
    }
    .buttonStyle(PressScale(scale: 0.96))
    .focused($focused, equals: doc.id)
    .onHover { inside in
      if inside { hovered = doc.id } else if hovered == doc.id { hovered = nil }
    }
    #if os(iOS)
    .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: Theme.rCard, style: .continuous))
    #endif
    .contextMenu { menu(doc) }
    .galleryZoomSource(id: doc.id, in: zoomNS)
    .accessibilityLabel(doc.title)
    .accessibilityHint("Opens the painting")
  }

  @ViewBuilder
  private func menu(_ doc: DocumentSummary) -> some View {
    Button { onOpen(doc.id) } label: { Label("Open", systemImage: "arrow.up.forward.square") }
    Button {
      renameText = doc.title
      renaming = doc
    } label: { Label("Rename", systemImage: "pencil") }
    Button { Task { await library.duplicate(doc.id) } } label: {
      Label("Duplicate", systemImage: "plus.square.on.square")
    }
    if let url = doc.package {
      ShareLink(item: url, preview: SharePreview(doc.title)) {
        Label("Share", systemImage: "square.and.arrow.up")
      }
    }
    Divider()
    Button(role: .destructive) { library.requestDelete(doc.id) } label: {
      Label("Delete", systemImage: "trash")
    }
  }

  /** Delete / backspace on the focused (or hovered) card asks to delete it. */
  @discardableResult
  private func deleteKey() -> Bool {
    guard renaming == nil, library.pendingDeletion == nil, let id = focused ?? hovered else { return false }
    library.requestDelete(id)
    return true
  }

  /* ---------------------------------------------------------- bindings */

  private var renamingBinding: Binding<Bool> {
    Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })
  }
  private var deletionBinding: Binding<Bool> {
    Binding(get: { library.pendingDeletion != nil }, set: { if !$0 { library.pendingDeletion = nil } })
  }
  private var errorBinding: Binding<Bool> {
    Binding(get: { library.lastError != nil }, set: { if !$0 { library.lastError = nil } })
  }
}

/* ------------------------------------------------------------ cards */

/** The well every card draws its picture in: a black square inside the glass. */
private struct Well<Content: View>: View {
  @ViewBuilder var content: Content
  var body: some View {
    Color.black
      .aspectRatio(1, contentMode: .fit)
      .overlay { content }
      .clipShape(RoundedRectangle(cornerRadius: Theme.rTile, style: .continuous))
      .overlay(
        RoundedRectangle(cornerRadius: Theme.rTile, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
  }
}

private struct PaintingCard: View {
  let doc: DocumentSummary
  let highlighted: Bool
  let focused: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Well {
        ThumbnailImage(url: doc.thumbnail, version: doc.thumbnailVersion, aspect: doc.aspect)
          .shadow(color: .black.opacity(0.6), radius: 10, y: 6)
          .padding(14)
          .scaleEffect(highlighted ? 1.03 : 1)
      }
      VStack(alignment: .leading, spacing: 3) {
        Text(doc.title)
          .font(Theme.font(15))
          .tracking(Theme.tracking(15, em: -0.015))
          .lineLimit(1)
          .truncationMode(.tail)
        TimelineView(.everyMinute) { ctx in
          Text("\(GalleryFormat.relative(doc.modifiedAt, now: ctx.date)) · \(GalleryFormat.strokes(doc.strokes))")
            .font(Theme.font(12, weight: .regular))
            .foregroundStyle(Theme.text2)
            .lineLimit(1)
        }
      }
      .padding(.horizontal, 6)
      .padding(.bottom, 4)
    }
    .padding(10)
    .background {
      RoundedRectangle(cornerRadius: Theme.rCard, style: .continuous)
        .fill(highlighted ? Theme.fill2 : Theme.fill)
    }
    .glassCard()
    .overlay {
      RoundedRectangle(cornerRadius: Theme.rCard, style: .continuous)
        .stroke(focused ? Theme.focus : (highlighted ? Theme.fill3 : .clear), lineWidth: focused ? 2 : 1)
    }
    .contentShape(RoundedRectangle(cornerRadius: Theme.rCard, style: .continuous))
    .scaleEffect(highlighted ? 1.015 : 1)
    .animation(Theme.spring, value: highlighted)
    .animation(Theme.out, value: focused)
  }
}

private struct NewPaintingCard: View {
  let phone: Bool
  let onNew: () -> Void
  @State private var hover = false

  var body: some View {
    Button(action: onNew) {
      VStack(alignment: .leading, spacing: 10) {
        Well {
          ZStack {
            Circle()
              .fill(.white)
              .frame(width: phone ? 56 : 68, height: phone ? 56 : 68)
              .shadow(color: .white.opacity(hover ? 0.22 : 0.08), radius: hover ? 22 : 12)
            Icon(.plus, size: phone ? 26 : 30, lineWidth: 2)
              .foregroundStyle(.black)
          }
          .scaleEffect(hover ? 1.06 : 1)
        }
        VStack(alignment: .leading, spacing: 3) {
          Text("New painting")
            .font(Theme.font(15))
            .tracking(Theme.tracking(15, em: -0.015))
          Text(phone ? "Blank canvas" : "Blank canvas · ⌘N")
            .font(Theme.font(12, weight: .regular))
            .foregroundStyle(Theme.text2)
        }
        .padding(.horizontal, 6)
        .padding(.bottom, 4)
      }
      .padding(10)
      .background {
        RoundedRectangle(cornerRadius: Theme.rCard, style: .continuous)
          .fill(hover ? Theme.fill2 : Theme.fill)
      }
      .glassCard()
      .contentShape(RoundedRectangle(cornerRadius: Theme.rCard, style: .continuous))
      .scaleEffect(hover ? 1.015 : 1)
      .animation(Theme.spring, value: hover)
    }
    .buttonStyle(PressScale(scale: 0.96))
    .keyboardShortcut("n", modifiers: .command)
    .onHover { hover = $0 }
    .accessibilityLabel("New painting")
  }
}

/* ------------------------------------------------------------ controls */

private struct CloudChip: View {
  let status: CloudStatus

  var body: some View {
    HStack(spacing: 7) {
      Image(systemName: status.symbol)
        .font(.system(size: 14, weight: .medium))
        .symbolEffect(.pulse, options: .repeating, isActive: status == .syncing)
        .contentTransition(.symbolEffect(.replace))
      Text(status.label)
        .font(Theme.font(13))
        .tracking(Theme.tracking(13))
        .lineLimit(1)
    }
    .foregroundStyle(tint)
    .padding(.horizontal, 14)
    .frame(height: 36)
    .glassPill()
    .help(status.detail)
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(status.label). \(status.detail)")
    .animation(Theme.springSoft, value: status)
  }

  private var tint: Color {
    switch status {
    case .error: return Theme.danger
    case .off: return Theme.text2
    default: return Theme.text
    }
  }
}

private struct SearchField: View {
  @Binding var text: String
  @FocusState private var focused: Bool

  var body: some View {
    HStack(spacing: 8) {
      Image(systemName: "magnifyingglass")
        .font(.system(size: 15, weight: .medium))
        .foregroundStyle(Theme.text2)
      TextField("", text: $text, prompt: Text("Search").foregroundStyle(Theme.text3))
        .textFieldStyle(.plain)
        .font(Theme.font(15))
        .focused($focused)
        .submitLabel(.search)
        .autocorrectionDisabled()
      if !text.isEmpty {
        Button {
          text = ""
        } label: {
          Image(systemName: "xmark.circle.fill")
            .font(.system(size: 15))
            .foregroundStyle(Theme.text2)
            .frame(width: 28, height: 28)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .transition(.opacity.combined(with: .scale(scale: 0.6)))
        .accessibilityLabel("Clear search")
      }
    }
    .padding(.leading, 16)
    .padding(.trailing, 8)
    .frame(height: Theme.control)
    .glassPill()
    .overlay(Capsule().stroke(focused ? Theme.focus.opacity(0.5) : .clear, lineWidth: 1))
    .contentShape(Capsule())
    .onTapGesture { focused = true }
    .animation(Theme.spring, value: text.isEmpty)
    .animation(Theme.out, value: focused)
    .keyboardShortcut("f", modifiers: .command)
  }
}

private struct SortControl: View {
  @Binding var sort: GallerySort
  @Namespace private var ns

  var body: some View {
    HStack(spacing: 2) {
      ForEach(GallerySort.allCases, id: \.self) { s in
        Button {
          withAnimation(Theme.spring) { sort = s }
        } label: {
          Text(s.label)
            .font(Theme.font(13))
            .tracking(Theme.tracking(13))
            .foregroundStyle(sort == s ? Color.black : Theme.text2)
            .padding(.horizontal, 14)
            .frame(height: 36)
            .background {
              if sort == s {
                Capsule().fill(.white).matchedGeometryEffect(id: "sort", in: ns)
              }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(PressScale(scale: 0.94))
        .accessibilityAddTraits(sort == s ? .isSelected : [])
      }
    }
    .padding(4)
    .glassPill()
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Sort")
  }
}

/* ------------------------------------------------------------ empty state */

private struct EmptyGallery: View {
  let status: CloudStatus
  let phone: Bool
  let onNew: () -> Void

  var body: some View {
    VStack(spacing: 18) {
      ZStack {
        Circle().fill(Theme.fill).frame(width: 88, height: 88)
        Icon(.newCanvas, size: 36, lineWidth: 1.5)
          .foregroundStyle(Theme.text)
      }
      VStack(spacing: 8) {
        Text("Your studio is empty")
          .font(.system(size: phone ? 22 : 26, weight: .semibold))
          .tracking(Theme.tracking(26, em: -0.02))
        Text(status == .off
          ? "Start a painting. Your works are saved here as you paint."
          : "Start a painting. Your works are saved as you paint and sync across your iPhone, iPad and Mac with iCloud.")
          .font(Theme.font(15, weight: .regular))
          .foregroundStyle(Theme.text2)
          .multilineTextAlignment(.center)
          .frame(maxWidth: 380)
      }
      Button(action: onNew) {
        HStack(spacing: 8) {
          Icon(.plus, size: 18, lineWidth: 2)
          Text("New painting").font(Theme.font(15))
        }
        .foregroundStyle(.black)
        .padding(.horizontal, 22)
        .frame(height: Theme.control)
        .background(Capsule().fill(.white))
        .contentShape(Capsule())
      }
      .buttonStyle(PressScale(scale: 0.94))
      .keyboardShortcut("n", modifiers: .command)
      .padding(.top, 4)
    }
    .padding(.vertical, phone ? 40 : 56)
    .padding(.horizontal, 24)
    .frame(maxWidth: .infinity)
    .glassCard()
    .padding(.top, phone ? 8 : 24)
  }
}

/* ------------------------------------------------------------ formatting */

enum GalleryFormat {
  /** The UI copy is English; dates and counts follow it rather than mixing languages. */
  static let locale = Locale(identifier: "en")

  private static let relativeFormatter: RelativeDateTimeFormatter = {
    let f = RelativeDateTimeFormatter()
    f.unitsStyle = .full
    f.dateTimeStyle = .named
    f.locale = GalleryFormat.locale
    return f
  }()

  /** "Just now", "5 minutes ago", "yesterday", or a date for older works. */
  static func relative(_ ms: Double, now: Date) -> String {
    let date = Date(timeIntervalSince1970: ms / 1000)
    let age = now.timeIntervalSince(date)
    if age < 60 { return "Just now" }
    if age < 7 * 86_400 { return relativeFormatter.localizedString(for: date, relativeTo: now).capitalizedFirst }
    let sameYear = Calendar.current.isDate(date, equalTo: now, toGranularity: .year)
    let style: Date.FormatStyle = sameYear ? .dateTime.day().month(.abbreviated) : .dateTime.day().month(.abbreviated).year()
    return date.formatted(style.locale(locale))
  }

  static func strokes(_ n: Int) -> String {
    n == 1 ? "1 stroke" : "\(n.formatted()) strokes"
  }
}

private extension String {
  var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

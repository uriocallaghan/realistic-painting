import SwiftUI
#if os(macOS)
  import AppKit
#endif

@main
struct VerbenaStudioApp: App {
  @State private var app = AppModel()
  #if os(macOS)
  @NSApplicationDelegateAdaptor private var delegate: AppDelegate
  #endif

  var body: some Scene {
    WindowGroup {
      AppRoot(app: app)
        .preferredColorScheme(.dark)
        #if os(macOS)
        .frame(minWidth: 720, minHeight: 540)
        .onAppear { delegate.app = app }
        #endif
    }
    #if os(macOS)
    .windowStyle(.hiddenTitleBar)
    .windowToolbarStyle(.unified(showsTitle: false))
    #endif
    .commands {
      CommandGroup(replacing: .newItem) {
        Button("New Painting") { Task { await app.newPainting() } }
          .keyboardShortcut("n", modifiers: .command)
        Button("All Works") { app.closeStudio() }
          .keyboardShortcut("o", modifiers: [.command, .shift])
          .disabled(app.studio == nil)
      }
      StudioCommands()
    }
  }
}

/**
 * The app's two places: the gallery of works and the studio. One Metal device
 * and its compiled pipelines are kept across paintings; each opened painting
 * gets its own Engine.
 */
@MainActor @Observable
final class AppModel {
  let library = LibraryModel()
  private(set) var studio: StudioModel?
  private(set) var openingId: String?
  var failure: String?
  @ObservationIgnored private var backend: MetalBackend?

  func open(_ id: String) async {
    guard openingId == nil, studio == nil else { return }
    openingId = id
    defer { openingId = nil }
    do {
      guard let store = await library.store() else { throw AppError("The painting library could not be opened.") }
      guard let doc = await store.loadDocument(id) else { throw AppError("This painting could not be read.") }
      let backend = try backend ?? MetalBackend.create()
      self.backend = backend
      #if os(iOS)
      // Phones have less GPU memory headroom: halve the undo atlas there.
      let phone = UIDevice.current.userInterfaceIdiom == .phone
      #else
      let phone = false
      #endif
      let engine = try await Engine.create(
        EngineOptions(
          backend: backend, persistence: store, document: doc, historyBudgetTiles: phone ? 512 : 1024))
      if !(await store.loadTiles(id)).isEmpty { _ = await engine.loadDocument(id) }
      await store.setMeta("lastDocId", id)
      withAnimation(Theme.springSoft) {
        studio = StudioModel(engine: engine, persistence: store) { [weak self] in self?.closeStudio() }
      }
    } catch {
      failure = (error as? AppError)?.message ?? error.localizedDescription
    }
  }

  func newPainting() async {
    if studio != nil {
      await closeStudioAndWait()
    }
    if let id = await library.create() { await open(id) }
  }

  func closeStudio() {
    Task { await closeStudioAndWait() }
  }

  /** True while the open painting is being written before it closes: the studio takes no more input. */
  private(set) var closing = false

  private func closeStudioAndWait() async {
    guard let s = studio, !closing else { return }
    closing = true
    defer { closing = false }
    s.endInput()
    // Everything reaches the disk before the engine (and the tile saves it still has queued) goes away.
    await s.engine.flush()
    withAnimation(Theme.springSoft) { studio = nil }
    s.destroy()
    s.engine.destroy()
    await library.refresh()
  }
}

#if os(macOS)
/** ⌘Q waits until the open painting is on disk. */
final class AppDelegate: NSObject, NSApplicationDelegate {
  weak var app: AppModel?

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    guard let studio = app?.studio else { return .terminateNow }
    Task { @MainActor in
      studio.endInput()
      await studio.engine.flush()
      sender.reply(toApplicationShouldTerminate: true)
    }
    return .terminateLater
  }
}
#endif

struct AppError: Error {
  let message: String
  init(_ message: String) { self.message = message }
}

struct AppRoot: View {
  @Bindable var app: AppModel

  var body: some View {
    ZStack {
      Theme.bg.ignoresSafeArea()
      if let studio = app.studio {
        StudioView(model: studio, keyboardShortcuts: false)
          .allowsHitTesting(!app.closing)
          #if os(iOS)
          // The studio is full screen like the installed web app: the top bar sits where the clock was.
          .statusBarHidden(true)
          .persistentSystemOverlays(.hidden)
          #endif
          .transition(.opacity.combined(with: .scale(scale: 0.98)))
      } else {
        GalleryView(
          library: app.library,
          onOpen: { id in Task { await app.open(id) } },
          onNew: { Task { await app.newPainting() } }
        )
        .overlay {
          if app.openingId != nil {
            ProgressView().controlSize(.large).tint(.white)
              .frame(maxWidth: .infinity, maxHeight: .infinity)
              .background(.black.opacity(0.35))
          }
        }
        .transition(.opacity)
      }
    }
    .alert(
      "Couldn't open the painting",
      isPresented: Binding(get: { app.failure != nil }, set: { if !$0 { app.failure = nil } })
    ) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(app.failure ?? "")
    }
  }
}

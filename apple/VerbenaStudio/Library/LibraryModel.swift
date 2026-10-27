/**
 * The user's works: the list the gallery shows, kept live from local saves
 * and from iCloud (other devices), plus the library operations.
 */
import Foundation
import Observation

@Observable @MainActor
final class LibraryModel {
  /** Every painting, newest first (modifiedAt). */
  private(set) var documents: [DocumentSummary] = []
  /** Where paintings are stored and whether iCloud is transferring. */
  private(set) var iCloudStatus: CloudStatus = .off
  /** False until the first listing arrives (the gallery holds its empty state until then). */
  private(set) var isLoaded = false
  /** A painting awaiting delete confirmation. */
  var pendingDeletion: DocumentSummary?
  /** The last failed operation, for an alert. */
  var lastError: String?

  @ObservationIgnored private(set) var persistence: Persistence?
  @ObservationIgnored private var cancelObserver: (() -> Void)?
  @ObservationIgnored private var refreshTask: Task<Void, Never>?
  @ObservationIgnored private var waiters: [CheckedContinuation<Persistence?, Never>] = []

  /** Opens the shared store itself. */
  init() {
    Task { await connect(nil) }
  }

  /** Uses a store the app already opened (the same shared instance `Persistence.open()` returns). */
  init(persistence: Persistence) {
    self.persistence = persistence
    Task { await connect(persistence) }
  }

  private func connect(_ given: Persistence?) async {
    var p = given
    if p == nil {
      do { p = try await Persistence.open() } catch {
        lastError = error.localizedDescription
        iCloudStatus = .error(error.localizedDescription)
        isLoaded = true
        resumeWaiters(nil)
        return
      }
    }
    guard let p else { return }
    persistence = p
    resumeWaiters(p)
    cancelObserver = p.observe { [weak self] event in
      Task { @MainActor in self?.handle(event) }
    }
    await refresh()
  }

  private func resumeWaiters(_ p: Persistence?) {
    let w = waiters
    waiters.removeAll()
    for c in w { c.resume(returning: p) }
  }

  /** The store, once open. */
  func store() async -> Persistence? {
    if let persistence { return persistence }
    if isLoaded { return nil }  // opening failed
    return await withCheckedContinuation { waiters.append($0) }
  }

  private func handle(_ event: PersistenceEvent) {
    switch event {
    case .documentsChanged, .storeMoved: scheduleRefresh()
    case let .status(s): iCloudStatus = s
    }
  }

  /** Re-lists soon, coalescing bursts (the studio saves after every stroke). */
  func scheduleRefresh() {
    refreshTask?.cancel()
    refreshTask = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(250))
      guard !Task.isCancelled else { return }
      await self?.refresh()
    }
  }

  func refresh() async {
    guard let p = persistence else { return }
    let list = await p.listDocuments()
    if list != documents { documents = list }
    isLoaded = true
  }

  func summary(_ id: String) -> DocumentSummary? { documents.first { $0.id == id } }

  /* ---------------------------------------------------------- operations */

  /** Saves a new, empty painting and returns its id. */
  @discardableResult
  func create(title: String = "Untitled Painting") async -> String? {
    guard let p = await store() else { return nil }
    let doc = createEmptyDocument(id: cryptoId(), title: title)
    do {
      try await p.saveDocument(doc)
      await refresh()
      return doc.id
    } catch {
      report(error)
      return nil
    }
  }

  @discardableResult
  func duplicate(_ id: String) async -> String? {
    guard let p = await store() else { return nil }
    do {
      let newId = try await p.duplicateDocument(id)
      await refresh()
      return newId
    } catch {
      report(error)
      return nil
    }
  }

  func rename(_ id: String, to title: String) async {
    guard let p = await store() else { return }
    let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty, clean != summary(id)?.title else { return }
    // Optimistic: the card shows the new name at once.
    if let i = documents.firstIndex(where: { $0.id == id }) { documents[i].title = clean }
    do { try await p.renameDocument(id, title: clean) } catch { report(error) }
    await refresh()
  }

  /** Asks the gallery to confirm deleting a painting. */
  func requestDelete(_ id: String) {
    pendingDeletion = summary(id)
  }

  /** Deletes the painting awaiting confirmation. */
  func confirmDelete() async {
    guard let doc = pendingDeletion else { return }
    pendingDeletion = nil
    await delete(doc.id)
  }

  /** Deletes without asking (callers that already confirmed). */
  func delete(_ id: String) async {
    guard let p = await store() else { return }
    documents.removeAll { $0.id == id }
    do { try await p.deleteDocument(id) } catch { report(error) }
    await refresh()
  }

  /** The `.verbena` package to share. */
  func packageURL(_ id: String) async -> URL? {
    await store()?.packageURL(id)
  }

  private func report(_ error: Error) {
    lastError = error is StorageFullError
      ? "There is no space left to save your painting."
      : error.localizedDescription
  }
}

extension CloudStatus {
  /** Short label for the gallery chip. */
  var label: String {
    switch self {
    case .available: return "iCloud"
    case .off: return "On this device"
    case .syncing: return "Syncing"
    case .error: return "Sync issue"
    }
  }

  var detail: String {
    switch self {
    case .available: return "Your paintings are saved in iCloud Drive and sync across your devices."
    case .off: return "iCloud is off. Your paintings are saved on this device only."
    case .syncing: return "Your paintings are syncing with iCloud."
    case let .error(message): return message
    }
  }

  var symbol: String {
    switch self {
    case .available: return "icloud"
    case .off: return "icloud.slash"
    case .syncing: return "arrow.triangle.2.circlepath.icloud"
    case .error: return "exclamationmark.icloud"
    }
  }
}

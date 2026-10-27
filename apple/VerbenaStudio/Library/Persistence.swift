/**
 * Document storage: one file package per painting, in iCloud Drive when it is
 * available, else in the app's own Documents folder.
 *
 * The native counterpart of `engine/src/doc/Persistence.ts` (IndexedDB on the
 * web). Same API, same semantics:
 *
 *   <Title>.verbena/
 *     document.json      the PaintingDocument without its strokes, plus
 *                        `strokeCount` and `strokeChunk`
 *     strokes/000000.json  strokes in chunks of `strokeChunk` (a JSON array
 *                        each), so saving a painting with thousands of
 *                        strokes rewrites only the chunks that changed
 *     tiles/<layer>/<tile>.bin  the latest snapshot of every painted 64×64
 *                        tile of every paint layer, deflated (see TileFile)
 *     thumbnail.png      the gallery picture
 *
 * All file work runs on one serial queue, coordinated with NSFileCoordinator
 * (iCloud's daemon reads and writes the same packages), behind `async` calls.
 * Meta (last opened document) lives in UserDefaults: it is per device.
 */
import Compression
import Foundation

/* ------------------------------------------------------------ contract types */

struct TilePlanes {
  var tile: Int
  /** Paint layer id (BASE_LAYER_ID when absent). */
  var layer: String?
  var w: Int
  var h: Int
  var paint: Data
  var height: Data
  var phys: Data
}

struct DocumentSummary: Identifiable, Hashable {
  var id: String
  var title: String
  /** ms since 1970, like the web's `Date.now()`. */
  var modifiedAt: Double
  var strokes: Int
  var thumbnail: URL?
  /** Canvas width / height, so the gallery draws the painting at its real proportions. */
  var aspect: Double = 1
  /** The thumbnail file's modification time: a cache key for the gallery. */
  var thumbnailVersion: Double = 0
  /** The `.verbena` package (to share it). */
  var package: URL? = nil
}

struct StorageFullError: Error {}

/** Where paintings live and how iCloud is doing. */
enum CloudStatus: Equatable, Sendable {
  /** Paintings are in iCloud Drive and nothing is transferring. */
  case available
  /** No iCloud account (or iCloud Drive is off for the app): paintings stay on this device. */
  case off
  /** Uploads or downloads in progress. */
  case syncing
  case error(String)
}

enum PersistenceEvent: Sendable {
  /** A painting was added, changed, renamed or removed (here or on another device). */
  case documentsChanged
  case status(CloudStatus)
  /** The store's folder changed (iCloud turned on or off): an open painting must be written again in full. */
  case storeMoved
}

/* ------------------------------------------------------------ Persistence */

final class Persistence: @unchecked Sendable {
  static let containerIdentifier = "iCloud.com.oriolocallaghan.VerbenaStudio"
  static let packageExtension = "verbena"
  /** Strokes per chunk file. A save rewrites at most the chunks from the first changed stroke on. */
  static let strokeChunk = 64

  private static let lock = NSLock()
  private static var shared: Task<Persistence, Error>?

  /** One store per process: every caller shares the same index and iCloud query. */
  static func open() async throws -> Persistence {
    let task: Task<Persistence, Error> = lock.withLock {
      if let t = shared { return t }
      let t = Task { try await Persistence().start() }
      shared = t
      return t
    }
    return try await task.value
  }

  /* Everything below `queue` is confined to it. */
  private let queue = DispatchQueue(label: "com.oriolocallaghan.VerbenaStudio.persistence", qos: .userInitiated)
  private let fm = FileManager()
  private let localRoot: URL
  private var cloudRoot: URL?
  private var root: URL { cloudRoot ?? localRoot }
  /** id → package. */
  private var index: [String: URL] = [:]
  /** package path → summary, valid while document.json keeps the same modification date. */
  private var summaries: [String: (stamp: Date, summary: DocumentSummary)] = [:]
  /** Stroke ids per document, in index order, known to match what is stored… */
  private var synced: [String: [String]] = [:]
  /** …as of this document.json modification date (another device may have rewritten it since). */
  private var syncedStamp: [String: Date] = [:]
  private var pendingDownloads = 0

  private let observersLock = NSLock()
  private var observers: [UUID: @Sendable (PersistenceEvent) -> Void] = [:]
  private var _status: CloudStatus = .off
  private var monitor: CloudMonitor?
  private var identityObserver: NSObjectProtocol?

  private init() {
    let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    localRoot = docs
  }

  deinit {
    if let o = identityObserver { NotificationCenter.default.removeObserver(o) }
  }

  private func start() async throws -> Persistence {
    try await run { try self.fm.createDirectory(at: self.localRoot, withIntermediateDirectories: true) }
    await resolveCloud()
    identityObserver = NotificationCenter.default.addObserver(
      forName: .NSUbiquityIdentityDidChange, object: nil, queue: nil
    ) { [weak self] _ in
      guard let self else { return }
      Task { await self.resolveCloud() }
    }
    return self
  }

  /* ---------------------------------------------------------- observing */

  /** iCloud status as last computed. */
  var cloudStatus: CloudStatus { observersLock.withLock { _status } }

  /**
   * Calls `handler` (on an arbitrary thread) on every change. The current
   * status is delivered right away. Returns a cancel closure.
   */
  @discardableResult
  func observe(_ handler: @escaping @Sendable (PersistenceEvent) -> Void) -> () -> Void {
    let id = UUID()
    let status = observersLock.withLock { () -> CloudStatus in
      observers[id] = handler
      return _status
    }
    handler(.status(status))
    return { [weak self] in
      guard let self else { return }
      _ = self.observersLock.withLock { self.observers.removeValue(forKey: id) }
    }
  }

  private func emit(_ e: PersistenceEvent) {
    let hs = observersLock.withLock { Array(observers.values) }
    for h in hs { h(e) }
  }

  private func setStatus(_ s: CloudStatus) {
    let changed = observersLock.withLock { () -> Bool in
      if _status == s { return false }
      _status = s
      return true
    }
    if changed { emit(.status(s)) }
  }

  /* ---------------------------------------------------------- iCloud */

  /**
   * Finds the ubiquity container (off the main thread: the first call can
   * take seconds), moves local paintings into it, and starts watching it.
   * Called at launch and whenever the iCloud account changes.
   */
  private func resolveCloud() async {
    let token = FileManager.default.ubiquityIdentityToken
    let container: URL? = token == nil
      ? nil
      : await withCheckedContinuation { c in
        DispatchQueue.global(qos: .userInitiated).async {
          c.resume(returning: FileManager.default.url(forUbiquityContainerIdentifier: Persistence.containerIdentifier))
        }
      }
    var migrationError: String?
    let docs = container?.appendingPathComponent("Documents", isDirectory: true)
    var moved = false
    _ = try? await run { () -> Void in
      moved = self.cloudRoot != docs
      if let docs {
        try? self.fm.createDirectory(at: docs, withIntermediateDirectories: true)
        self.cloudRoot = docs
        do { try self.migrateLocalToCloud() } catch { migrationError = error.localizedDescription }
      } else {
        self.cloudRoot = nil
      }
      self.summaries.removeAll()
      self.synced.removeAll()
      self.syncedStamp.removeAll()
      _ = self.scan()
    }
    if moved { emit(.storeMoved) }
    let old = monitor
    monitor = nil
    if docs != nil {
      monitor = await MainActor.run {
        old?.stop()
        let m = CloudMonitor { [weak self] update in self?.monitorDidUpdate(update) }
        m.start()
        return m
      }
    } else if let old {
      await MainActor.run { old.stop() }
    }
    if let migrationError {
      setStatus(.error(migrationError))
    } else if docs != nil {
      setStatus(pendingDownloadsSnapshot > 0 ? .syncing : .available)
    } else {
      // No account, or iCloud Drive switched off for the app: paintings stay on this device.
      setStatus(.off)
    }
    emit(.documentsChanged)
  }

  private var pendingDownloadsSnapshot: Int { queue.sync { pendingDownloads } }

  /** Moves every package of the local Documents folder into iCloud Drive (queue). */
  private func migrateLocalToCloud() throws {
    guard let cloudRoot else { return }
    let local = (try? fm.contentsOfDirectory(at: localRoot, includingPropertiesForKeys: nil)) ?? []
    let packages = local.filter { $0.pathExtension == Self.packageExtension }
    guard !packages.isEmpty else { return }
    _ = scan()  // the cloud index, to spot a painting that is already there
    var firstError: Error?
    for src in packages {
      guard let mine = readSummary(src) else { continue }
      if let there = index[mine.id], let theirs = readSummary(there) {
        // The same painting on both sides: keep the newer one.
        if theirs.modifiedAt >= mine.modifiedAt {
          try? coordinatedDelete(src)
          continue
        }
        try? coordinatedDelete(there)
      }
      let dst = uniquePackageURL(for: mine.title, in: cloudRoot)
      do {
        try fm.setUbiquitous(true, itemAt: src, destinationURL: dst)
        index[mine.id] = dst
      } catch {
        firstError = firstError ?? error
      }
    }
    if let firstError { throw firstError }
  }

  /** NSMetadataQuery saw a change in the container (main thread). */
  private func monitorDidUpdate(_ u: CloudMonitor.Update) {
    queue.async {
      for url in u.needsDownload { try? self.fm.startDownloadingUbiquitousItem(at: url) }
      for url in u.conflicted { self.resolveConflicts(url) }
      self.pendingDownloads = u.needsDownload.count
      if self.cloudRoot != nil {
        self.setStatus(u.failed ? .error(u.errorMessage ?? "iCloud sync failed") : (u.syncing ? .syncing : .available))
      }
      if u.changed { self.emit(.documentsChanged) }
    }
  }

  /* ---------------------------------------------------------- documents */

  /** Save metadata and only the strokes that changed since the last save. */
  func saveDocument(_ doc: PaintingDocument) async throws {
    try await run {
      let url = try self.packageForSaving(id: doc.id, title: doc.title)
      try self.coordinatedWrite(url) { url in
        let strokesDir = url.appendingPathComponent("strokes", isDirectory: true)
        try self.fm.createDirectory(at: strokesDir, withIntermediateDirectories: true)
        let docURL = url.appendingPathComponent("document.json")
        let stamp = self.modificationDate(docURL)
        let have: [String]
        if let s = self.synced[doc.id], stamp != nil, self.syncedStamp[doc.id] == stamp {
          have = s
        } else {
          have = self.storedStrokeIds(url)
        }
        let n = Self.strokeChunk
        let count = doc.strokes.count
        // Rewrite from the first index whose stroke differs (undo + new stroke
        // truncates the history and appends), drop whatever is left beyond.
        var from = 0
        while from < have.count, from < count, have[from] == doc.strokes[from].id { from += 1 }
        if have.count > count { from = min(from, count) }
        let lastChunk = count == 0 ? -1 : (count - 1) / n
        if from < count || have.count != count, lastChunk >= 0 {
          let enc = JSONEncoder()
          for c in min(from / n, lastChunk)...lastChunk {
            let slice = Array(doc.strokes[(c * n)..<min(count, (c + 1) * n)])
            try enc.encode(slice).write(to: Self.chunkURL(strokesDir, c), options: .atomic)
          }
        }
        // Metadata after the strokes: its strokeCount never runs ahead of them.
        var meta = doc
        meta.strokes = []
        var obj = try JSONSerialization.jsonObject(with: JSONEncoder().encode(meta)) as? [String: Any] ?? [:]
        obj.removeValue(forKey: "strokes")
        obj["strokeCount"] = count
        obj["strokeChunk"] = n
        try JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]).write(to: docURL, options: .atomic)
        for (c, file) in self.chunkFiles(strokesDir) where c > lastChunk { try? self.fm.removeItem(at: file) }
        self.synced[doc.id] = doc.strokes.map(\.id)
        self.syncedStamp[doc.id] = self.modificationDate(docURL)
      }
    }
    emit(.documentsChanged)
  }

  func loadDocument(_ id: String) async -> PaintingDocument? {
    guard let url = await packageURL(id) else { return nil }
    guard await ensureDownloaded(url) else { return nil }
    return try? await run { () -> PaintingDocument? in
      self.resolveConflicts(url)
      return try self.coordinatedRead(url) { url -> PaintingDocument? in
        let docURL = url.appendingPathComponent("document.json")
        let raw = try Data(contentsOf: docURL)
        guard let obj = try JSONSerialization.jsonObject(with: raw) as? [String: Any] else { return nil }
        let count = (obj["strokeCount"] as? Int) ?? 0
        let n = (obj["strokeChunk"] as? Int) ?? Self.strokeChunk
        let strokesDir = url.appendingPathComponent("strokes", isDirectory: true)
        // Splice the chunks' arrays into one document (no re-encoding of the strokes).
        var body = Data("{\"strokes\":[".utf8)
        var first = true
        let chunks = count == 0 ? 0 : (count - 1) / n + 1
        for c in 0..<chunks {
          // A chunk that can't be read fails the whole load: carrying on would shift the later strokes down
          // and the next save would write the shorter list, deleting the strokes past the gap for good.
          guard let data = try? Data(contentsOf: Self.chunkURL(strokesDir, c)),
            let inner = Self.arrayInner(data)
          else { return nil }
          if inner.isEmpty { continue }
          if !first { body.append(UInt8(ascii: ",")) }
          body.append(inner)
          first = false
        }
        body.append(UInt8(ascii: "]"))
        var rest = obj
        rest.removeValue(forKey: "strokes")
        rest.removeValue(forKey: "strokeCount")
        rest.removeValue(forKey: "strokeChunk")
        let restData = try JSONSerialization.data(withJSONObject: rest)
        // restData is "{…}": append its members after the strokes.
        if restData.count > 2 {
          body.append(UInt8(ascii: ","))
          body.append(restData.dropFirst())
        } else {
          body.append(UInt8(ascii: "}"))
        }
        var doc = try migrateDocument(body)
        if doc.strokes.count > count { doc.strokes = Array(doc.strokes.prefix(count)) }  // interrupted save
        self.synced[id] = doc.strokes.map(\.id)
        self.syncedStamp[id] = self.modificationDate(docURL)
        return doc
      }
    } ?? nil
  }

  func listDocuments() async -> [DocumentSummary] {
    (try? await run { self.scan() }) ?? []
  }

  func deleteDocument(_ id: String) async throws {
    try await run {
      if let url = self.index[id] ?? self.lookup(id) { try self.coordinatedDelete(url) }
      self.index.removeValue(forKey: id)
      self.synced.removeValue(forKey: id)
      self.syncedStamp.removeValue(forKey: id)
    }
    if await getMeta("lastDocId") == id { await setMeta("lastDocId", nil) }
    emit(.documentsChanged)
  }

  /* ---------------------------------------------------------- tiles */

  func saveTiles(_ docId: String, rev: Int, _ tiles: [TilePlanes], layer: String = BASE_LAYER_ID) async throws {
    guard !tiles.isEmpty else { return }
    try await run {
      let url = try self.packageForSaving(id: docId, title: nil)
      try self.coordinatedWrite(url) { url in
        let dir = Self.layerDir(url, layer)
        try self.fm.createDirectory(at: dir, withIntermediateDirectories: true)
        for t in tiles {
          let file = TileFile.encode(t, rev: rev)
          try file.write(to: dir.appendingPathComponent("\(t.tile).bin"), options: .atomic)
        }
      }
    }
  }

  func loadTiles(_ docId: String) async -> [TilePlanes] {
    guard let url = await packageURL(docId), await ensureDownloaded(url) else { return [] }
    return (try? await run {
      try self.coordinatedRead(url) { url -> [TilePlanes] in
        let tilesDir = url.appendingPathComponent("tiles", isDirectory: true)
        var out: [TilePlanes] = []
        let layers = (try? self.fm.contentsOfDirectory(at: tilesDir, includingPropertiesForKeys: nil)) ?? []
        for dir in layers {
          let layer = dir.lastPathComponent.removingPercentEncoding ?? dir.lastPathComponent
          let files = (try? self.fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
          for f in files where f.pathExtension == "bin" {
            guard let tile = Int(f.deletingPathExtension().lastPathComponent),
              let data = try? Data(contentsOf: f),
              let planes = TileFile.decode(data, tile: tile, layer: layer)
            else {
              print("[verbena] skipping unreadable tile", f.path)
              continue
            }
            out.append(planes)
          }
        }
        return out
      }
    }) ?? []
  }

  /** Remove every tile of one paint layer (the layer was deleted or merged away). */
  func deleteLayerTiles(_ docId: String, _ layer: String) async throws {
    try await run {
      guard let url = self.index[docId] ?? self.lookup(docId) else { return }
      try self.coordinatedWrite(url) { url in
        let dir = Self.layerDir(url, layer)
        if self.fm.fileExists(atPath: dir.path) { try self.fm.removeItem(at: dir) }
      }
    }
  }

  func deleteTiles(_ docId: String) async throws {
    try await run {
      guard let url = self.index[docId] ?? self.lookup(docId) else { return }
      try self.coordinatedWrite(url) { url in
        let dir = url.appendingPathComponent("tiles", isDirectory: true)
        if self.fm.fileExists(atPath: dir.path) { try self.fm.removeItem(at: dir) }
      }
    }
  }

  /* ---------------------------------------------------------- meta, thumbnail */

  private static let metaPrefix = "verbena.meta."

  func getMeta(_ key: String) async -> String? {
    UserDefaults.standard.string(forKey: Self.metaPrefix + key)
  }

  func setMeta(_ key: String, _ value: String?) async {
    if let value { UserDefaults.standard.set(value, forKey: Self.metaPrefix + key) }
    else { UserDefaults.standard.removeObject(forKey: Self.metaPrefix + key) }
  }

  func saveThumbnail(_ docId: String, png: Data) async {
    _ = try? await run {
      let url = try self.packageForSaving(id: docId, title: nil)
      try self.coordinatedWrite(url) { url in
        try png.write(to: url.appendingPathComponent("thumbnail.png"), options: .atomic)
      }
    }
    emit(.documentsChanged)
  }

  /* ---------------------------------------------------------- library operations */

  /** The package of a painting, if it exists (for sharing). */
  func packageURL(_ id: String) async -> URL? {
    try? await run { self.index[id] ?? self.lookup(id) }
  }

  /** Renames a painting (its title and its package). */
  func renameDocument(_ id: String, title: String) async throws {
    let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty, let url = await packageURL(id), await ensureDownloaded(url) else { return }
    try await run {
      try self.coordinatedWrite(url) { url in
        try self.rewriteMeta(url) { obj in
          obj["title"] = clean
          obj["modifiedAt"] = Date().timeIntervalSince1970 * 1000
        }
      }
      _ = try self.packageForSaving(id: id, title: clean)
      self.syncedStamp.removeValue(forKey: id)
    }
    emit(.documentsChanged)
  }

  /** Copies a painting (strokes, tiles, thumbnail) under a new id. Returns the new id. */
  @discardableResult
  func duplicateDocument(_ id: String, title: String? = nil) async throws -> String? {
    guard let src = await packageURL(id), await ensureDownloaded(src) else { return nil }
    let newId = cryptoId()
    try await run {
      guard let s = self.readSummary(src) else { throw CocoaError(.fileReadCorruptFile) }
      let newTitle = title ?? "\(s.title) copy"
      let dst = self.uniquePackageURL(for: newTitle, in: self.root)
      var err: NSError?
      var inner: Error?
      NSFileCoordinator(filePresenter: nil).coordinate(
        readingItemAt: src, options: [], writingItemAt: dst, options: .forReplacing, error: &err
      ) { r, w in
        do {
          try self.fm.copyItem(at: r, to: w)
          try self.rewriteMeta(w) { obj in
            let now = Date().timeIntervalSince1970 * 1000
            obj["id"] = newId
            obj["title"] = newTitle
            obj["createdAt"] = now
            obj["modifiedAt"] = now
          }
        } catch { inner = error }
      }
      if let e = err ?? inner { throw Self.mapError(e) }
      self.index[newId] = dst
    }
    emit(.documentsChanged)
    return newId
  }

  /* ---------------------------------------------------------- internals (queue) */

  private func run<T>(_ body: @escaping () throws -> T) async throws -> T {
    try await withCheckedThrowingContinuation { (c: CheckedContinuation<T, Error>) in
      queue.async {
        do { c.resume(returning: try body()) } catch { c.resume(throwing: Self.mapError(error)) }
      }
    }
  }

  private static func mapError(_ error: Error) -> Error {
    if error is StorageFullError { return error }
    let ns = error as NSError
    if ns.domain == NSCocoaErrorDomain && ns.code == NSFileWriteOutOfSpaceError { return StorageFullError() }
    if ns.domain == NSPOSIXErrorDomain && ns.code == Int(ENOSPC) { return StorageFullError() }
    if let u = ns.userInfo[NSUnderlyingErrorKey] as? NSError,
      u.domain == NSPOSIXErrorDomain && u.code == Int(ENOSPC)
    {
      return StorageFullError()
    }
    return error
  }

  private func coordinatedRead<T>(_ url: URL, _ body: (URL) throws -> T) throws -> T {
    var err: NSError?
    var result: Result<T, Error>?
    NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: url, options: [], error: &err) { u in
      result = Result { try body(u) }
    }
    if let err { throw err }
    guard let result else { throw CocoaError(.fileReadUnknown) }
    return try result.get()
  }

  private func coordinatedWrite<T>(
    _ url: URL, options: NSFileCoordinator.WritingOptions = [], _ body: (URL) throws -> T
  ) throws -> T {
    var err: NSError?
    var result: Result<T, Error>?
    NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url, options: options, error: &err) { u in
      result = Result { try body(u) }
    }
    if let err { throw err }
    guard let result else { throw CocoaError(.fileWriteUnknown) }
    return try result.get()
  }

  private func coordinatedDelete(_ url: URL) throws {
    try coordinatedWrite(url, options: .forDeleting) { u in
      if self.fm.fileExists(atPath: u.path) { try self.fm.removeItem(at: u) }
    }
  }

  private func coordinatedMove(_ src: URL, to dst: URL) throws {
    var err: NSError?
    var inner: Error?
    let c = NSFileCoordinator(filePresenter: nil)
    c.coordinate(writingItemAt: src, options: .forMoving, writingItemAt: dst, options: .forReplacing, error: &err) {
      s, d in
      do {
        c.item(at: s, willMoveTo: d)
        try self.fm.moveItem(at: s, to: d)
        c.item(at: s, didMoveTo: d)
      } catch { inner = error }
    }
    if let e = err ?? inner { throw e }
  }

  /** Reads document.json, lets `edit` change it, writes it back (inside a coordinated write). */
  private func rewriteMeta(_ url: URL, _ edit: (inout [String: Any]) -> Void) throws {
    let docURL = url.appendingPathComponent("document.json")
    var obj = try JSONSerialization.jsonObject(with: Data(contentsOf: docURL)) as? [String: Any] ?? [:]
    edit(&obj)
    try JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]).write(to: docURL, options: .atomic)
  }

  /**
   * The package to write a document into: the existing one (renamed when the
   * title changed), or a new one named after the title.
   */
  private func packageForSaving(id: String, title: String?) throws -> URL {
    if let url = index[id] ?? lookup(id) {
      guard let title else { return url }
      let want = Self.sanitize(title)
      if Self.baseName(url) == want { return url }
      let dst = uniquePackageURL(for: title, in: url.deletingLastPathComponent())
      do {
        try coordinatedMove(url, to: dst)
        index[id] = dst
        summaries.removeValue(forKey: url.path)
        return dst
      } catch {
        return url  // keep the old name rather than fail the save
      }
    }
    let url = uniquePackageURL(for: title ?? "Untitled Painting", in: root)
    try coordinatedWrite(url) { u in try self.fm.createDirectory(at: u, withIntermediateDirectories: true) }
    index[id] = url
    return url
  }

  /** Index miss: rescan once (a painting may have just arrived from iCloud). */
  private func lookup(_ id: String) -> URL? {
    _ = scan()
    return index[id]
  }

  /** Lists the root, refreshes the index, asks iCloud for what is not downloaded. */
  @discardableResult
  private func scan() -> [DocumentSummary] {
    let keys: [URLResourceKey] = [.isDirectoryKey]
    let items = (try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: keys)) ?? []
    var byId: [String: DocumentSummary] = [:]
    var seen = Set<String>()
    var pending = 0
    for url in items {
      let name = url.lastPathComponent
      if name.hasPrefix("."), name.hasSuffix(".icloud") {
        // An iCloud placeholder (".Title.verbena.icloud"): fetch the real item.
        let real = String(name.dropFirst().dropLast(".icloud".count))
        if real.hasSuffix("." + Self.packageExtension) {
          try? fm.startDownloadingUbiquitousItem(at: root.appendingPathComponent(real, isDirectory: true))
          pending += 1
        }
        continue
      }
      guard url.pathExtension == Self.packageExtension else { continue }
      seen.insert(url.path)
      guard let s = readSummary(url) else {
        if cloudRoot != nil {
          try? fm.startDownloadingUbiquitousItem(at: url)
          pending += 1
        }
        continue
      }
      if let prev = byId[s.id], prev.modifiedAt >= s.modifiedAt { continue }
      byId[s.id] = s
    }
    for k in summaries.keys where !seen.contains(k) { summaries.removeValue(forKey: k) }
    var next = byId.compactMapValues(\.package)
    // Packages created by saveTiles/saveThumbnail before their first saveDocument have no document.json yet.
    for (id, u) in index where next[id] == nil && fm.fileExists(atPath: u.path) && u.deletingLastPathComponent() == root {
      next[id] = u
    }
    index = next
    pendingDownloads = max(pendingDownloads, pending)
    return byId.values.sorted { $0.modifiedAt > $1.modifiedAt }
  }

  /** The summary of one package from its document.json (cached by modification date). */
  private func readSummary(_ url: URL) -> DocumentSummary? {
    let docURL = url.appendingPathComponent("document.json")
    guard let stamp = modificationDate(docURL) else { return nil }
    let thumbURL = url.appendingPathComponent("thumbnail.png")
    let thumbStamp = modificationDate(thumbURL)
    if var cached = summaries[url.path], cached.stamp == stamp {
      cached.summary.thumbnail = thumbStamp == nil ? nil : thumbURL
      cached.summary.thumbnailVersion = thumbStamp?.timeIntervalSince1970 ?? 0
      return cached.summary
    }
    guard
      let data = try? coordinatedRead(url, { u in try Data(contentsOf: u.appendingPathComponent("document.json")) }),
      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let id = obj["id"] as? String
    else { return nil }
    let canvas = obj["canvas"] as? [String: Any]
    let w = (canvas?["width"] as? Double) ?? 1
    let h = (canvas?["height"] as? Double) ?? 1
    let s = DocumentSummary(
      id: id,
      title: (obj["title"] as? String) ?? "Untitled Painting",
      modifiedAt: (obj["modifiedAt"] as? Double) ?? stamp.timeIntervalSince1970 * 1000,
      strokes: (obj["strokeCount"] as? Int) ?? ((obj["strokes"] as? [Any])?.count ?? 0),
      thumbnail: thumbStamp == nil ? nil : thumbURL,
      aspect: h > 0 ? max(0.1, min(10, w / h)) : 1,
      thumbnailVersion: thumbStamp?.timeIntervalSince1970 ?? 0,
      package: url)
    summaries[url.path] = (stamp, s)
    return s
  }

  /** Ids of the strokes stored in a package, in order. */
  private func storedStrokeIds(_ url: URL) -> [String] {
    struct IdOnly: Decodable { let id: String }
    let docURL = url.appendingPathComponent("document.json")
    guard let raw = try? Data(contentsOf: docURL),
      let obj = try? JSONSerialization.jsonObject(with: raw) as? [String: Any]
    else { return [] }
    let count = (obj["strokeCount"] as? Int) ?? 0
    let n = (obj["strokeChunk"] as? Int) ?? Self.strokeChunk
    // A different chunk size: report nothing stored so every chunk is rewritten at ours.
    guard n == Self.strokeChunk else { return [] }
    let dir = url.appendingPathComponent("strokes", isDirectory: true)
    var ids: [String] = []
    let chunks = count == 0 ? 0 : (count - 1) / n + 1
    for c in 0..<chunks {
      guard let data = try? Data(contentsOf: Self.chunkURL(dir, c)),
        let rows = try? JSONDecoder().decode([IdOnly].self, from: data)
      else { break }
      ids += rows.map(\.id)
    }
    return Array(ids.prefix(count))
  }

  private func chunkFiles(_ dir: URL) -> [(Int, URL)] {
    let files = (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
    return files.compactMap { f in
      guard f.pathExtension == "json", let c = Int(f.deletingPathExtension().lastPathComponent) else { return nil }
      return (c, f)
    }
  }

  private static func chunkURL(_ dir: URL, _ c: Int) -> URL {
    dir.appendingPathComponent(String(format: "%06d.json", c))
  }

  private static func layerDir(_ url: URL, _ layer: String) -> URL {
    var allowed = CharacterSet.alphanumerics
    allowed.insert(charactersIn: "-_")
    let name = layer.addingPercentEncoding(withAllowedCharacters: allowed) ?? layer
    return url.appendingPathComponent("tiles", isDirectory: true).appendingPathComponent(name, isDirectory: true)
  }

  /** The bytes between a JSON array's brackets. */
  private static func arrayInner(_ data: Data) -> Data? {
    guard let open = data.firstIndex(of: UInt8(ascii: "[")),
      let close = data.lastIndex(of: UInt8(ascii: "]")), close > open
    else { return nil }
    let inner = data[(open + 1)..<close]
    return inner.allSatisfy { $0 == 0x20 || $0 == 0x0a || $0 == 0x0d || $0 == 0x09 } ? Data() : Data(inner)
  }

  private func modificationDate(_ url: URL) -> Date? {
    (try? fm.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date
  }

  /** A file-name-safe version of a title. */
  static func sanitize(_ title: String) -> String {
    var s = title.trimmingCharacters(in: .whitespacesAndNewlines)
    s = String(s.unicodeScalars.map { c -> Character in
      if c == "/" || c == ":" || c == "\\" || CharacterSet.controlCharacters.contains(c) { return "-" }
      return Character(c)
    })
    while s.hasPrefix(".") { s.removeFirst() }
    s = s.trimmingCharacters(in: .whitespaces)
    if s.count > 80 { s = String(s.prefix(80)).trimmingCharacters(in: .whitespaces) }
    return s.isEmpty ? "Untitled Painting" : s
  }

  /** "Title 2" → "Title" (the numbered suffix uniquePackageURL adds). */
  private static func baseName(_ url: URL) -> String {
    let stem = url.deletingPathExtension().lastPathComponent
    if let r = stem.range(of: #" \d+$"#, options: .regularExpression) { return String(stem[..<r.lowerBound]) }
    return stem
  }

  /** Copies one version of a package into the store as a new painting titled "… (conflict)". */
  private func keepConflictCopy(of src: URL) {
    guard let summary = readSummary(src) else { return }
    let newId = cryptoId()
    let title = "\(summary.title) (conflict)"
    let dst = uniquePackageURL(for: title, in: root)
    do {
      try fm.copyItem(at: src, to: dst)
      try rewriteMeta(dst) { obj in
        obj["id"] = newId
        obj["title"] = title
      }
      index[newId] = dst
    } catch {
      try? fm.removeItem(at: dst)
    }
  }

  private func uniquePackageURL(for title: String, in dir: URL) -> URL {
    let base = Self.sanitize(title)
    var n = 1
    while true {
      let name = n == 1 ? base : "\(base) \(n)"
      let url = dir.appendingPathComponent("\(name).\(Self.packageExtension)", isDirectory: true)
      let placeholder = dir.appendingPathComponent(".\(name).\(Self.packageExtension).icloud")
      if !fm.fileExists(atPath: url.path) && !fm.fileExists(atPath: placeholder.path) { return url }
      n += 1
    }
  }

  /**
   * Another device saved the same painting while this one did: keep the newest
   * version, mark the others resolved and drop them.
   */
  private func resolveConflicts(_ url: URL) {
    guard let conflicts = NSFileVersion.unresolvedConflictVersionsOfItem(at: url), !conflicts.isEmpty else { return }
    try? coordinatedWrite(url) { url in
      let current = NSFileVersion.currentVersionOfItem(at: url)
      let currentDate = current?.modificationDate ?? .distantPast
      let newest = conflicts.max(by: { ($0.modificationDate ?? .distantPast) < ($1.modificationDate ?? .distantPast) })
      let newestWins = newest.map { ($0.modificationDate ?? .distantPast) > currentDate } ?? false
      // Nothing is thrown away: every version that loses is kept as a painting of its own, "… (conflict)".
      if newestWins { self.keepConflictCopy(of: url) }
      for v in conflicts where !(newestWins && v === newest) { self.keepConflictCopy(of: v.url) }
      if newestWins, let newest { _ = try? newest.replaceItem(at: url, options: []) }
      for v in conflicts { v.isResolved = true }
      try? NSFileVersion.removeOtherVersionsOfItem(at: url)
    }
    summaries.removeValue(forKey: url.path)
    for (id, u) in index where u == url {
      synced.removeValue(forKey: id)
      syncedStamp.removeValue(forKey: id)
    }
  }

  /** Waits (up to a minute) for an iCloud item to be downloaded. Local files return at once. */
  private func ensureDownloaded(_ url: URL) async -> Bool {
    func status() -> URLResourceValues? {
      var u = url
      u.removeAllCachedResourceValues()
      return try? u.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey])
    }
    guard let v = status(), v.isUbiquitousItem == true else { return true }
    if v.ubiquitousItemDownloadingStatus == .current { return true }
    try? FileManager.default.startDownloadingUbiquitousItem(at: url)
    for _ in 0..<240 {
      try? await Task.sleep(for: .milliseconds(250))
      if Task.isCancelled { return false }
      if status()?.ubiquitousItemDownloadingStatus == .current { return true }
    }
    return FileManager.default.fileExists(atPath: url.appendingPathComponent("document.json").path)
  }
}

/* ------------------------------------------------------------ tile files */

/**
 * `tiles/<layer>/<tile>.bin`: a 32-byte little-endian header, then the three
 * planes (paint, height, phys) joined and deflated.
 *
 *   0  "VBTL"      magic
 *   4  u16 1       format version
 *   6  u16 flags   bit 0: payload deflated (raw DEFLATE, COMPRESSION_ZLIB)
 *                  bit 1: phys.y holds the binder (absent: viscosity, migrated on load)
 *   8  u32 rev     the save revision
 *  12  u32 w, 16 u32 h
 *  20  u32 paint bytes, 24 u32 height bytes, 28 u32 phys bytes
 */
enum TileFile {
  static let magic: [UInt8] = Array("VBTL".utf8)
  static let headerSize = 32
  static let flagCompressed: UInt16 = 1
  static let flagPhysYBinder: UInt16 = 2

  static func encode(_ t: TilePlanes, rev: Int) -> Data {
    var joined = Data(capacity: t.paint.count + t.height.count + t.phys.count)
    joined.append(t.paint)
    joined.append(t.height)
    joined.append(t.phys)
    let packed = deflate(joined)
    var flags = flagPhysYBinder
    if packed != nil { flags |= flagCompressed }
    var out = Data(capacity: headerSize + (packed?.count ?? joined.count))
    out.append(contentsOf: magic)
    append(&out, UInt16(1))
    append(&out, flags)
    for v in [rev, t.w, t.h, t.paint.count, t.height.count, t.phys.count] { append(&out, UInt32(truncatingIfNeeded: v)) }
    out.append(packed ?? joined)
    return out
  }

  static func decode(_ data: Data, tile: Int, layer: String) -> TilePlanes? {
    guard data.count >= headerSize, Array(data.prefix(4)) == magic else { return nil }
    let flags: UInt16 = read(data, 6)
    let w = Int(read(data, 12) as UInt32), h = Int(read(data, 16) as UInt32)
    let lp = Int(read(data, 20) as UInt32), lh = Int(read(data, 24) as UInt32), lq = Int(read(data, 28) as UInt32)
    let body = Data(data.dropFirst(headerSize))
    let total = lp + lh + lq
    let buf: Data
    if flags & flagCompressed != 0 {
      guard let b = inflate(body, size: total) else { return nil }
      buf = b
    } else {
      buf = body
    }
    guard buf.count >= total else { return nil }  // truncated: skip rather than corrupt the canvas
    var phys = Data(buf[(lp + lh)..<total])
    if flags & flagPhysYBinder == 0 { migratePhysY(&phys) }
    return TilePlanes(
      tile: tile, layer: layer, w: w, h: h,
      paint: Data(buf[0..<lp]), height: Data(buf[lp..<(lp + lh)]), phys: phys)
  }

  /** Planes written before the binder: their phys.y was viscosity. Every such film was oil paint (binder 0). */
  static func migratePhysY(_ phys: inout Data) {
    phys.withUnsafeMutableBytes { raw in
      let half = raw.bindMemory(to: UInt16.self)
      var i = 1
      while i < half.count { half[i] = 0; i += 4 }
    }
  }

  static func deflate(_ src: Data) -> Data? {
    guard !src.isEmpty else { return nil }
    let cap = src.count + 1024
    var dst = Data(count: cap)
    let n = dst.withUnsafeMutableBytes { d in
      src.withUnsafeBytes { s in
        compression_encode_buffer(
          d.bindMemory(to: UInt8.self).baseAddress!, cap,
          s.bindMemory(to: UInt8.self).baseAddress!, src.count, nil, COMPRESSION_ZLIB)
      }
    }
    guard n > 0, n < src.count else { return nil }  // incompressible: store as is
    dst.count = n
    return dst
  }

  static func inflate(_ src: Data, size: Int) -> Data? {
    guard size > 0 else { return Data() }
    guard !src.isEmpty else { return nil }
    var dst = Data(count: size)
    let n = dst.withUnsafeMutableBytes { d in
      src.withUnsafeBytes { s in
        compression_decode_buffer(
          d.bindMemory(to: UInt8.self).baseAddress!, size,
          s.bindMemory(to: UInt8.self).baseAddress!, src.count, nil, COMPRESSION_ZLIB)
      }
    }
    return n == size ? dst : nil
  }

  private static func append<T: FixedWidthInteger>(_ d: inout Data, _ v: T) {
    withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) }
  }

  private static func read<T: FixedWidthInteger>(_ d: Data, _ offset: Int) -> T {
    var v: T = 0
    let start = d.startIndex + offset
    withUnsafeMutableBytes(of: &v) { $0.copyBytes(from: d[start..<(start + MemoryLayout<T>.size)]) }
    return T(littleEndian: v)
  }
}

/* ------------------------------------------------------------ iCloud monitor */

/**
 * Watches the ubiquity container's Documents with NSMetadataQuery: remote
 * additions, changes and deletions, transfers in progress and conflicts.
 */
@MainActor
final class CloudMonitor: NSObject {
  struct Update: Sendable {
    var changed: Bool
    var syncing: Bool
    var failed: Bool
    var errorMessage: String?
    var needsDownload: [URL]
    var conflicted: [URL]
  }

  private let query = NSMetadataQuery()
  private let onUpdate: (Update) -> Void
  private var tokens: [NSObjectProtocol] = []

  init(onUpdate: @escaping (Update) -> Void) {
    self.onUpdate = onUpdate
    super.init()
    query.searchScopes = [NSMetadataQueryUbiquitousDocumentsScope]
    query.predicate = NSPredicate(format: "%K LIKE %@", NSMetadataItemFSNameKey, "*.\(Persistence.packageExtension)")
    query.notificationBatchingInterval = 0.5
  }

  func start() {
    let nc = NotificationCenter.default
    for name in [Notification.Name.NSMetadataQueryDidFinishGathering, .NSMetadataQueryDidUpdate] {
      tokens.append(
        nc.addObserver(forName: name, object: query, queue: .main) { [weak self] _ in
          MainActor.assumeIsolated { self?.process() }
        })
    }
    query.start()
  }

  func stop() {
    query.stop()
    for t in tokens { NotificationCenter.default.removeObserver(t) }
    tokens.removeAll()
  }

  private func process() {
    query.disableUpdates()
    defer { query.enableUpdates() }
    var u = Update(changed: true, syncing: false, failed: false, errorMessage: nil, needsDownload: [], conflicted: [])
    for case let item as NSMetadataItem in query.results {
      guard let url = item.value(forAttribute: NSMetadataItemURLKey) as? URL else { continue }
      let status = item.value(forAttribute: NSMetadataUbiquitousItemDownloadingStatusKey) as? String
      let downloading = (item.value(forAttribute: NSMetadataUbiquitousItemIsDownloadingKey) as? Bool) ?? false
      let uploading = (item.value(forAttribute: NSMetadataUbiquitousItemIsUploadingKey) as? Bool) ?? false
      let conflicts = (item.value(forAttribute: NSMetadataUbiquitousItemHasUnresolvedConflictsKey) as? Bool) ?? false
      if status != NSMetadataUbiquitousItemDownloadingStatusCurrent {
        u.syncing = true
        if !downloading { u.needsDownload.append(url) }
      }
      if downloading || uploading { u.syncing = true }
      if conflicts { u.conflicted.append(url) }
      for key in [NSMetadataUbiquitousItemUploadingErrorKey, NSMetadataUbiquitousItemDownloadingErrorKey] {
        if let e = item.value(forAttribute: key) as? NSError {
          u.failed = true
          u.errorMessage = e.localizedDescription
        }
      }
    }
    onUpdate(u)
  }
}

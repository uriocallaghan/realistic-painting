/**
 * Undo/redo as exact GPU tile snapshots.
 *
 * Before a stroke first touches a tile, the tile is copied into an atlas
 * ("pre"); when the stroke ends every touched tile is copied again ("post").
 * Undo and redo are then plain texture copies — exact, instant, and
 * independent of simulation determinism. Memory is bounded by a slot budget;
 * the oldest strokes lose their snapshots first.
 */
import Foundation

private final class Record_ {
  /** paint layer slot the stroke changed */
  let layer: Int
  var tiles: [Int] = []
  var pre: [Int] = []
  var post: [Int] = []
  init(layer: Int) { self.layer = layer }
}

final class TileHistory {
  private let cols: Int
  private let aPaint: GpuTexture
  private let aHeight: GpuTexture
  private let aPhys: GpuTexture
  private var free: [Int] = []
  private var undoStack: [Record_] = []
  private var redoStack: [Record_] = []
  private var current: Record_? = nil
  private var currentSet = Set<Int>()
  private var overflow = false
  let budget: Int
  private let backend: MetalBackend
  private let canvas: CanvasState

  init(_ backend: MetalBackend, _ canvas: CanvasState, _ budgetTiles: Int) {
    self.backend = backend
    self.canvas = canvas
    let maxDim = backend.caps.limits.maxTextureDimension2D
    let maxCols = maxDim / TILE_SIZE
    var cols = Int(Double(budgetTiles).squareRoot().rounded(.up))
    cols = min(cols, maxCols)
    self.cols = cols
    budget = cols * cols
    let size = cols * TILE_SIZE
    let usage: TextureUsage = [.copySrc, .copyDst]
    aPaint = backend.createTexture(
      TextureDesc(label: "history-paint", width: size, height: size, format: .rgba16float, usage: usage))
    aHeight = backend.createTexture(
      TextureDesc(label: "history-height", width: size, height: size, format: .r32float, usage: usage))
    aPhys = backend.createTexture(
      TextureDesc(label: "history-phys", width: size, height: size, format: .rgba16float, usage: usage))
    free.reserveCapacity(budget)
    var i = budget - 1
    while i >= 0 {
      free.append(i)
      i -= 1
    }
  }

  var canUndo: Bool { !undoStack.isEmpty && current == nil }
  var canRedo: Bool { !redoStack.isEmpty && current == nil }
  var usedSlots: Int { budget - free.count }
  var memoryBytes: Int {
    let px = cols * TILE_SIZE
    return px * px * (8 + 4 + 8)
  }

  private func slotOrigin(_ slot: Int) -> (Int, Int) {
    ((slot % cols) * TILE_SIZE, (slot / cols) * TILE_SIZE)
  }

  private func alloc() -> Int? {
    if free.isEmpty {
      // Free the redo stack first, then the oldest undo records.
      while free.isEmpty, let r = redoStack.popLast() { release(r) }
      while free.isEmpty, !undoStack.isEmpty { release(undoStack.removeFirst()) }
    }
    return free.popLast()
  }

  private func release(_ r: Record_) {
    for s in r.pre { free.append(s) }
    for s in r.post { free.append(s) }
  }

  private func copyToAtlas(_ rec: CommandRecorder, _ tile: Int, _ slot: Int, _ layer: Int) {
    let r = canvas.tileRect(tile)
    let (ax, ay) = slotOrigin(slot)
    let c = canvas
    rec.copyTextureToTexture(c.paint, r.ix, r.iy, aPaint, ax, ay, r.iw, r.ih, srcLayer: layer, dstLayer: 0)
    rec.copyTextureToTexture(c.height_, r.ix, r.iy, aHeight, ax, ay, r.iw, r.ih, srcLayer: layer, dstLayer: 0)
    rec.copyTextureToTexture(c.phys, r.ix, r.iy, aPhys, ax, ay, r.iw, r.ih, srcLayer: layer, dstLayer: 0)
  }

  private func copyFromAtlas(_ rec: CommandRecorder, _ tile: Int, _ slot: Int, _ layer: Int) {
    let r = canvas.tileRect(tile)
    let (ax, ay) = slotOrigin(slot)
    let c = canvas
    rec.copyTextureToTexture(aPaint, ax, ay, c.paint, r.ix, r.iy, r.iw, r.ih, srcLayer: 0, dstLayer: layer)
    rec.copyTextureToTexture(aHeight, ax, ay, c.height_, r.ix, r.iy, r.iw, r.ih, srcLayer: 0, dstLayer: layer)
    rec.copyTextureToTexture(aPhys, ax, ay, c.phys, r.ix, r.iy, r.iw, r.ih, srcLayer: 0, dstLayer: layer)
  }

  /** Start recording a stroke on the active layer. */
  func beginStroke() {
    while let r = redoStack.popLast() { release(r) }
    current = Record_(layer: canvas.activeSlot)
    currentSet = Set()
    overflow = false
  }

  /** Snapshot tiles of `rect` that this stroke has not touched yet. Call before modifying them. */
  func markDirty(_ rec: CommandRecorder, _ rect: Rect) {
    guard let cur = current else { return }
    for tile in tilesInRect(rect, TILE_SIZE, canvas.tilesPerRow, canvas.tileRows) {
      if currentSet.contains(tile) { continue }
      currentSet.insert(tile)
      cur.tiles.append(tile)
      if overflow { continue }
      guard let slot = alloc() else {
        overflow = true
        continue
      }
      cur.pre.append(slot)
      copyToAtlas(rec, tile, slot, cur.layer)
    }
  }

  /** Returns the tiles the stroke touched. */
  func endStroke(_ rec: CommandRecorder) -> [Int] {
    let cur = current
    current = nil
    guard let cur else { return [] }
    if !overflow {
      for tile in cur.tiles {
        let slot = alloc()
        if slot == nil || cur.pre.count != cur.tiles.count {
          overflow = true
          break
        }
        cur.post.append(slot!)
        copyToAtlas(rec, tile, slot!, cur.layer)
      }
    }
    if overflow {
      // Snapshots are incomplete: the history before this point is no longer
      // consistent, so drop it rather than restore a wrong state.
      release(cur)
      while let r = undoStack.popLast() { release(r) }
    } else if cur.tiles.isEmpty {
      // Nothing was touched: not an undo step.
      release(cur)
    } else {
      undoStack.append(cur)
    }
    return cur.tiles
  }

  /** Restore the last stroke's "before" tiles; returns the region and the layer it was on. */
  func undo(_ rec: CommandRecorder) -> (rect: Rect, layer: Int)? {
    guard let r = undoStack.popLast() else { return nil }
    var rect: Rect? = nil
    for (i, tile) in r.tiles.enumerated() {
      copyFromAtlas(rec, tile, r.pre[i], r.layer)
      rect = unionRect(rect, canvas.tileRect(tile))
    }
    redoStack.append(r)
    return rect.map { ($0, r.layer) }
  }

  func redo(_ rec: CommandRecorder) -> (rect: Rect, layer: Int)? {
    guard let r = redoStack.popLast() else { return nil }
    var rect: Rect? = nil
    for (i, tile) in r.tiles.enumerated() {
      copyFromAtlas(rec, tile, r.post[i], r.layer)
      rect = unionRect(rect, canvas.tileRect(tile))
    }
    undoStack.append(r)
    return rect.map { ($0, r.layer) }
  }

  /** Forget every stroke on `layer` (the layer was deleted or merged away). */
  func dropLayer(_ layer: Int) {
    for i in stride(from: undoStack.count - 1, through: 0, by: -1) where undoStack[i].layer == layer {
      release(undoStack[i])
      undoStack.remove(at: i)
    }
    for i in stride(from: redoStack.count - 1, through: 0, by: -1) where redoStack[i].layer == layer {
      release(redoStack[i])
      redoStack.remove(at: i)
    }
  }

  func clear() {
    while let r = undoStack.popLast() { release(r) }
    while let r = redoStack.popLast() { release(r) }
    current = nil
  }

  func destroy() {
    aPaint.destroy()
    aHeight.destroy()
    aPhys.destroy()
  }
}

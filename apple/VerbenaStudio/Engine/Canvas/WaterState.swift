/**
 * Water and ink still moving in the paper (stroke/wash.ts), for the active layer only. Ink dries in
 * seconds, so none of this is saved or kept in the undo history: before anything that needs a settled
 * surface (undo, another layer, saving a new document) the wash is run to the end.
 *
 * One texel holds the whole state of a pixel, so a wash step reads each neighbour once (wash.wgsl
 * wash_unpack):
 *
 *   rgba32uint  x W water µm, y S suspended ink µm, z F caught ink not yet in the film µm (f32 bits:
 *               a step changes them by far less than half-float resolution),
 *               w masstone of that ink (√ rgb, 8 bits each) and its hiding / 4 (8 bits)
 *
 * The wash steps ping-pong between `water` and `spare`; every frame ends with the state back in
 * `water`, which is what the renderer and the brushes read. `win` is the window-sized snapshot the
 * brushes read while they write `water`.
 */
import Foundation

final class WaterState {
  let water: GpuTexture
  let spare: GpuTexture
  let win: GpuTexture
  private let backend: MetalBackend
  let width: Int
  let height: Int
  let windowSize: Int

  init(_ backend: MetalBackend, _ width: Int, _ height: Int, _ windowSize: Int) {
    self.backend = backend
    self.width = width
    self.height = height
    self.windowSize = windowSize
    let usage: TextureUsage = [.storage, .sampled, .copySrc, .copyDst]
    func make(_ label: String, _ w: Int, _ h: Int) -> GpuTexture {
      backend.createTexture(TextureDesc(label: label, width: w, height: h, format: .rgba32uint, usage: usage))
    }
    water = make("water", width, height)
    spare = make("water-spare", width, height)
    win = make("win-water", windowSize, windowSize)
    // WebGPU hands out zeroed textures; Metal does not: start on dry paper.
    clear()
  }

  /** Copy `rect` of the wash into the window at (0,0). */
  func snapshot(_ rec: CommandRecorder, _ rect: Rect) {
    if rect.w <= 0 || rect.h <= 0 { return }
    rec.copyTextureToTexture(water, rect.ix, rect.iy, win, 0, 0, rect.iw, rect.ih, srcLayer: 0, dstLayer: 0)
  }

  /** Dry paper everywhere (a new or loaded painting). */
  func clear() {
    let rows = min(height, 128)
    for t in [water, spare] {
      var y = 0
      while y < height {
        let h = min(rows, height - y)
        backend.clearTexture(t, 0, y, width, h)
        y += rows
      }
    }
  }

  var memoryBytes: Int {
    (2 * width * height + windowSize * windowSize) * TextureFormat.rgba32uint.bytesPerPixel
  }

  func destroy() {
    for t in [water, spare, win] { t.destroy() }
  }
}

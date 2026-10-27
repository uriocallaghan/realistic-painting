/** Readings of engine data the studio chrome needs, in one place. */
import Foundation

extension BrushPreset {
  /** `sizeRange`: [min, max] in px. */
  var sizeBounds: (lo: Double, hi: Double) { (sizeRange[0], sizeRange[1]) }
  /** `medium === 'ink'` */
  var isInk: Bool { medium == .ink }
  var isWaterOnly: Bool { waterOnly ?? false }
}

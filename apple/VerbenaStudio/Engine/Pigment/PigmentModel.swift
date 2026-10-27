/**
 * Pigment mixing behind a replaceable interface.
 *
 * Every model has a Swift implementation (the reference, in `PigmentMath.swift`)
 * and an equivalent shader fragment compiled into the pigment variants of the
 * shaders that mix or shade paint (`deposit__km_lite`, `deposit__rgb_lite`, …).
 * The web build's conformance test asserts both agree.
 */
typealias PigmentModel = PigmentMath

extension PigmentMath {
  /** The pigment suffix of the precompiled shader entry points: "km_lite" / "rgb_lite". */
  var shaderVariant: String {
    switch id {
    case .kmLite: return "km_lite"
    case .rgbLite: return "rgb_lite"
    }
  }
}

let kmLite: PigmentModel = kmLiteMath
let rgbLite: PigmentModel = rgbLiteMath

let pigmentModels: [PigmentModelId: PigmentModel] = [
  .kmLite: kmLite,
  .rgbLite: rgbLite,
]

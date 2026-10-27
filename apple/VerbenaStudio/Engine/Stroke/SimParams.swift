/** Enable individual passes (for the Lab). */
struct SimPasses: Hashable, Sendable {
  var displace: Bool
  var paste: Bool
  var mixwet: Bool
  var drying: Bool
}

/** Tunable simulation constants. Exposed to the Paint Lab; defaults are the shipped behaviour. */
struct SimParams: Hashable, Sendable {
  /** µm of film at which the bare canvas is 63 % covered (spatial coverage, not opacity). */
  var kCov: Double
  /** Scattering length of the paint, µm: a layer this thick hides ~63 % of what is under it. */
  var scatterLen: Double
  /** Maximum groove depth a bristle can carve, µm. */
  var grooveCap: Double
  /** Multiplier on wet-paint displacement. */
  var displaceGain: Double
  /** Multiplier on wet-on-wet pigment diffusion. */
  var mixGain: Double
  /** Drying time constant for a thin film, seconds of document time. Oil stays workable for tens of minutes. */
  var wetTau: Double
  /** Levelling (self-smoothing) of very wet paint, 0..1. */
  var leveling: Double
  /** Spacing between simulation substeps, px. */
  var spacing: Double
  /** Max substeps per frame. */
  var maxSubstepsPerFrame: Int
  /** Enable individual passes (for the Lab). */
  var passes: SimPasses
}

let DEFAULT_SIM_PARAMS = SimParams(
  kCov: 4,
  scatterLen: 18,
  grooveCap: 80,
  displaceGain: 0.8,
  mixGain: 0.15,
  wetTau: 1200,
  leveling: 0.12,
  spacing: 0.75,
  maxSubstepsPerFrame: 96,
  passes: SimPasses(displace: true, paste: true, mixwet: true, drying: true))

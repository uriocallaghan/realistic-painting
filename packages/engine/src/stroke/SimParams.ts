/** Tunable simulation constants. Exposed to the Paint Lab; defaults are the shipped behaviour. */
export interface SimParams {
  /** µm of film at which the bare canvas is 63 % covered (spatial coverage, not opacity). */
  kCov: number;
  /** Scattering length of the paint, µm: a layer this thick hides ~63 % of what is under it. */
  scatterLen: number;
  /** Maximum groove depth a bristle can carve, µm. */
  grooveCap: number;
  /** Multiplier on wet-paint displacement. */
  displaceGain: number;
  /** Multiplier on wet-on-wet pigment diffusion. */
  mixGain: number;
  /** Drying time constant for a thin film, seconds of document time. Oil stays workable for tens of minutes. */
  wetTau: number;
  /** Levelling (self-smoothing) of very wet paint, 0..1. */
  leveling: number;
  /** Spacing between simulation substeps, px. */
  spacing: number;
  /** Max substeps per frame. */
  maxSubstepsPerFrame: number;
  /** Enable individual passes (for the Lab). */
  passes: { displace: boolean; paste: boolean; mixwet: boolean; drying: boolean };
}

export const DEFAULT_SIM_PARAMS: SimParams = {
  kCov: 4,
  scatterLen: 18,
  grooveCap: 80,
  displaceGain: 0.8,
  mixGain: 0.15,
  wetTau: 1200,
  leveling: 0.12,
  spacing: 0.75,
  maxSubstepsPerFrame: 96,
  passes: { displace: true, paste: true, mixwet: true, drying: true },
};

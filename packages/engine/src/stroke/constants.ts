/**
 * Visual height gain of the paint relief at the default impasto depth. Films
 * are simulated at true thickness (tens to hundreds of µm), but a painting is
 * judged under a raking studio lamp at arm's length, where those ridges read
 * several times deeper than a flat-lit pixel slope suggests.
 */
export const IMPASTO_GAIN = 2.6;

/** Batch limits shared by the GPU pipeline and the CPU twin. */
export const MAX_BRISTLES = 256;
export const MAX_SUBSTEPS_PER_BATCH = 32;
export const MAX_SPLATS = MAX_BRISTLES * MAX_SUBSTEPS_PER_BATCH;

/**
 * Where a stroke's paste crumbs sit in the deposit noise field, px. Every
 * stroke gets its own offset, so the crumbs of a new stroke land on top of
 * the previous ones instead of lining up with them. Small enough for f32 hashing.
 */
export function crumbOffset(seed: number): [number, number] {
  const s = seed >>> 0;
  return [(s % 1021) * 1.37, ((s >>> 10) % 1019) * 1.61];
}

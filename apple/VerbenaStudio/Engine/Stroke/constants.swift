/**
 * Visual height gain of the paint relief at the default impasto depth. Films
 * are simulated at true thickness (tens to hundreds of µm), but a painting is
 * judged under a raking studio lamp at arm's length, where those ridges read
 * several times deeper than a flat-lit pixel slope suggests.
 */
let IMPASTO_GAIN = 2.6

/** Batch limits shared by the GPU pipeline and the CPU twin. */
let MAX_BRISTLES = 256
let MAX_SUBSTEPS_PER_BATCH = 32
let MAX_SPLATS = MAX_BRISTLES * MAX_SUBSTEPS_PER_BATCH

/**
 * Where a stroke's paste crumbs sit in the deposit noise field, px. Every
 * stroke gets its own offset, so the crumbs of a new stroke land on top of
 * the previous ones instead of lining up with them. Small enough for f32 hashing.
 */
func crumbOffset(_ seed: Int) -> (Double, Double) {
  let s = UInt32(truncatingIfNeeded: seed)
  return (Double(s % 1021) * 1.37, Double((s >> 10) % 1019) * 1.61)
}

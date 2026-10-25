/**
 * Visual height gain of the paint relief at the default impasto depth. Films
 * are simulated at true thickness (tens to hundreds of µm), but a painting is
 * judged under a raking studio lamp at arm's length, where those ridges read
 * several times deeper than a flat-lit pixel slope suggests.
 */
export const IMPASTO_GAIN = 3.5;

/** Batch limits shared by the GPU pipeline and the CPU twin. */
export const MAX_BRISTLES = 256;
export const MAX_SUBSTEPS_PER_BATCH = 32;
export const MAX_SPLATS = MAX_BRISTLES * MAX_SUBSTEPS_PER_BATCH;

/** Batch limits shared by the GPU pipeline and the CPU twin. */
export const MAX_BRISTLES = 256;
export const MAX_SUBSTEPS_PER_BATCH = 32;
export const MAX_SPLATS = MAX_BRISTLES * MAX_SUBSTEPS_PER_BATCH;

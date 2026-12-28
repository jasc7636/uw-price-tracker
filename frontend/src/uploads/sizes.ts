// How files are divided into requests. The tests of chunked uploads replace this module.

/** The most files the server takes in one request. */
export const MAX_FILES = 20
/**
 * Files added together that have more bytes than this in total are split by
 * size too, not only by number. A single file with more is sent in chunks.
 */
export const SPLIT_ABOVE_BYTES = 80_000_000
/** The most bytes in one batch when they are split by size. A larger file is sent alone. */
export const MAX_BATCH_BYTES = 50_000_000

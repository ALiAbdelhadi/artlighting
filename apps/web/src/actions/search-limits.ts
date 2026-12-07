/**
 * The header search's limits, shared by the field (client) and the
 * prerendered search index it filters (`lib/search-index.ts`).
 */

/** Shorter terms match most of the catalogue and are not worth a round trip. */
export const MIN_SEARCH_LENGTH = 2;

/** Rows the dropdown shows; the rest are behind "view all". */
export const SEARCH_SHOWN = 6;

// Birger vs. "konsensus". Shared by scripts/sync-data.mjs (computes the
// numbers), StatsDashboard.vue and the front/about pages (describe them), so
// all of them scale scores and call a gap "even" the same way.
//
// Outside scores go onto Birger's 1–6 die by mapping each scale's own
// endpoints onto 1 and 6. IMDb and TMDB run 1–10, not 0–10: treating them as
// 0–10 puts their floor at 1.5 and makes Birger look stricter than he is.
// Rotten Tomatoes is left out on purpose: it is the share of critics who
// liked a film, not an average grade.

/** IMDb / TMDB, 1–10 → 1–6. @param {number} x */
export const fromTen = (x) => 1 + ((x - 1) * 5) / 9;

/** Metacritic, 0–100 → 1–6. @param {number} x */
export const fromHundred = (x) => 1 + x / 20;

/** Gaps smaller than this many pips read as "the same". */
export const EVEN = 0.05;

/**
 * @param {number} diff Birger minus consensus, in pips
 * @returns {'strict' | 'mild' | 'even'}
 */
export const verdict = (diff) => (diff <= -EVEN ? 'strict' : diff >= EVEN ? 'mild' : 'even');

/** Years with fewer matched films than this are too noisy to show. */
export const MIN_YEAR_N = 20;

// «Same film, same critic, weeks apart → same review» — shared by
// legacy/build-legacy.mjs (Wayback cross-posts) and build-dataset.mjs (NRK
// republishes). The old sections cross-published, and the ~50 that were
// hand-migrated to p3.no were sometimes re-dated by a fortnight («Mulholland
// Drive»: 18.03 vs 04.04). A cinema review and its DVD review sit months
// apart, so they survive.
export const DUP_WINDOW_DAYS = 45;

export const normTitle = (s) => (s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a')
  .replace(/&[a-z#0-9]+;/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

export const days = (a, b) => Math.abs(new Date(a) - new Date(b)) / 864e5;

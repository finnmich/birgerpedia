// Which people get a page, and which of those pages search engines should
// index. Shared by lib/people.ts (builds the pages), scripts/sync-data.mjs
// (the search palette's index) and astro.config.mjs (the sitemap), so all
// three agree on the same people.
//
// `total` counts a person once per review per role, so directing and
// writing the same film is two.

/**
 * @param {{ total: number, directed: number, hasProfile: boolean }} p
 *   directed: reviews the person directed or created
 */
export function hasPersonPage({ total, directed, hasProfile }) {
  // A one-credit director qualifies only with a TMDB portrait; without one
  // the page is a single review card and nothing else.
  return total >= 2 || (directed >= 1 && hasProfile);
}

// One or two reviews make a page that says little the review pages don't,
// and there are thousands of them. They stay for readers who click through,
// but out of search results and the sitemap, so the index holds the pages
// worth finding.
/** @param {number} total */
export function isIndexedPerson(total) {
  return total >= 3;
}

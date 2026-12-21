// Shape of a record in data/processed/reviews.json — what build-dataset.mjs
// emits as the "slim" public dataset.

export interface Author {
  id: string | null;
  name: string | null;
  url: string | null;
  email?: string | null;
  inferred?: boolean;
}

export interface Factbox {
  tittel: string | null;
  originaltittel: string | null;
  regi: string | null;
  serieskaper: string | null;
  manus: string | null;
  skuespillere: string[] | null;
  distributor: string | null;
  sjanger: string[] | null;
  lengde: string | null;
  lengdeMinutes: number | null;
  aldersgrense: string | null;
  norgespremiere: string | null;        // ISO date
  norgespremiereRaw?: string | null;
  produksjonsAr: string | null;
  land: string[] | null;
  sprak: string | null;
  produsent: string | null;
  foto: string | null;
  musikk: string | null;
  klipp: string | null;
  basertPa: string | null;
  utgiver?: string | null;
  spillselskap?: string | null;
}

// Present only on the 2000–2006 reviews recovered from the Wayback Machine
// (scripts/legacy/). `Review.url` is the live nrk.no page when one still
// exists and is otherwise the same link as `archiveUrl`.
export interface LegacySource {
  source: 'wayback';
  path: string;                          // old nrk.no path, e.g. film/filmanmeldelser/2496251.html
  archiveUrl: string;
  coAuthors: string[];
  bylineFrom: 'av' | 'signature' | 'ingress';
  ratingFrom: string[];                  // which rating strips/suffixes agreed
}

// An NRK rerun of the review as a new article (PLAN.md § 4). `id` and `name`
// rebuild the republish's old slug, which redirects here.
export interface Republish {
  id: string;
  url: string;
  name: string;
  publishedAt: string;                   // when NRK republished it
}

export interface Review {
  id: string;
  url: string;
  type: 'Movie' | 'TVSeries' | 'Game' | 'VideoGame' | string;
  name: string;
  originalTitle: string | null;
  headline: string | null;
  abstract: string | null;
  rating: number | null;                 // 1..6
  ratingMax: number;
  publishedAt: string | null;            // ISO
  modifiedAt: string | null;             // ISO
  author: Author | null;
  image: string | null;
  section: string | null;
  platform: string | null;               // Kino | Netflix | distributor
  reviewType: string | null;             // Film | Serie | Spill
  language?: string | null;              // nb | nn | sme | … (unset on Wayback-era records)
  factbox: Factbox;
  wordCount: number;
  legacy?: LegacySource;
  republished?: Republish[];             // oldest first
  countries?: string[];                  // ISO 3166-1, confident TMDB matches only (lib/data.ts)
}

export interface ReviewIndexEntry extends Review {
  year: number;                          // derived
  decade: number;                        // derived
  no: number;                            // chronological review number, oldest = 1
  slug: string;                          // url slug
  searchHaystack: string;                // lowercased concat for client search
}

export type SortKey = 'newest' | 'oldest' | 'rating-high' | 'rating-low' | 'a-z' | 'z-a';

export interface ActiveFilters {
  q: string;
  ratings: Set<number>;
  types: Set<string>;            // 'Movie' | 'TVSeries' | 'Game'
  yearMin: number | null;
  yearMax: number | null;
  genres: Set<string>;            // lowercased
  director: string;
  actor: string;
  sort: SortKey;
}

/** Birger's average vs. consensus over the same films, on the 1–6 die. */
export interface ConsensusRow {
  n: number;
  birger: number;
  consensus: number;
  diff: number;
}

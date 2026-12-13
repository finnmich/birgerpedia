// Build-time accessor for the trimmed TMDB enrichment aggregate.
//
// We read the JSON via `fs.readFileSync` (not `import enrichmentJson from
// '../_data/enrichment.json'`) because Vite would otherwise wrap the entire
// 4.4 MB JSON in a JS module on every page that imports this file — which
// adds ~30 s to cold-start for every uncached page in dev. Reading the
// file directly bypasses Vite's transform pipeline entirely.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isConfidentMatch } from './tmdb-match.mjs';
import type { ReviewIndexEntry } from './types';

// Resolve relative to the project working directory, not import.meta.url —
// Astro bundles lib files into the build output, which changes the
// effective `import.meta.url`, breaking a relative path. `process.cwd()`
// stays at the app/ root in both `astro dev` and `astro build`.
const PRIMARY = resolve(process.cwd(), 'src', '_data', 'enrichment.json');
// Fallback path: if a fresh clone (or `astro build` running before
// sync-data has produced src/_data/enrichment.json) needs the data, read
// the committed snapshot directly.
const FALLBACK = resolve(process.cwd(), '..', 'data', 'processed', 'tmdb-enrichment.json');

let _map: Record<string, Enrichment> | null = null;
function load(): Record<string, Enrichment> {
  if (_map) return _map;
  for (const p of [PRIMARY, FALLBACK]) {
    try {
      // JSON.parse is typed `any`, so a file containing a bare `null` (or a
      // number, or an array) used to sail straight through and get returned
      // as the map — every later `load()[id]` would then throw and take the
      // build down. Check the shape before accepting it, and fall through to
      // the next candidate path if it isn't an object.
      const parsed: unknown = JSON.parse(readFileSync(p, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        _map = parsed as Record<string, Enrichment>;
        return _map;
      }
      console.error(`[enrichment] ${p} did not contain a JSON object — ignoring`);
    } catch { /* try next */ }
  }
  console.error('[enrichment] no enrichment data found at PRIMARY or FALLBACK');
  _map = {};
  return _map;
}

export interface CastMember {
  name: string;
  character: string | null;
  profile: string | null;
}

export interface WatchProvider {
  id: number;
  name: string;
  logo: string | null;
  priority: number;
}

export interface WatchProvidersNO {
  flatrate: WatchProvider[];
  ads: WatchProvider[];
  rent: WatchProvider[];
  buy: WatchProvider[];
  link: string | null;
}

export interface Enrichment {
  miss?: boolean;
  mediaType: 'movie' | 'tv' | null;
  tmdbId: number | null;
  confidence: 'high' | 'medium' | 'low' | null;
  title: string | null;
  originalTitle: string | null;
  releaseDate: string | null;
  runtime: number | null;
  tagline: string | null;
  overview: string | null;
  genres: string[];
  keywords: string[];
  poster: string | null;
  backdrop: string | null;
  voteAverage: number | null;
  voteCount: number | null;
  popularity: number | null;
  budget: number | null;
  revenue: number | null;
  productionCompanies: string[];
  productionCountries: string[];
  productionCountryCodes?: string[];     // ISO 3166-1, parallel to productionCountries
  spokenLanguages: string[];
  crew: {
    director: { name: string; profile: string | null } | null;
    writer: string | null;
    dop: string | null;
    composer: string | null;
    editor: string | null;
    creators?: string[];     // TV-series creators; absent in pre-2026 snapshot entries
  };
  cast: CastMember[];
  external: { imdb: string | null; wikidata: string | null; instagram: string | null };
  collection: { id: number; name: string; poster: string | null } | null;
  watchProvidersNO: WatchProvidersNO | null;
}

export function enrichmentFor(reviewId: string): Enrichment | null {
  const e = load()[reviewId];
  if (!e || (e as any).miss) return null;
  return e;
}

export function allEnrichment(): Record<string, Enrichment> {
  return load();
}

export function tmdbUrl(e: Enrichment): string | null {
  if (!e.tmdbId || !e.mediaType) return null;
  return `https://www.themoviedb.org/${e.mediaType}/${e.tmdbId}`;
}

export function imdbUrl(e: Enrichment): string | null {
  return e.external?.imdb ? `https://www.imdb.com/title/${e.external.imdb}/` : null;
}

export function wikidataUrl(e: Enrichment): string | null {
  return e.external?.wikidata ? `https://www.wikidata.org/wiki/${e.external.wikidata}` : null;
}

// The work's original release date (ISO), from TMDB only when the match is
// one we trust: a wrong date in a title or in schema.org is worse than none.
export function releaseDateFor(reviewId: string): string | null {
  const e = enrichmentFor(reviewId);
  return e && isConfidentMatch(e) ? e.releaseDate || null : null;
}

// The year shown beside a title, e.g. "Dragetreneren (2025)". Falls back to
// the Norwegian premiere NRK lists when TMDB has no trusted date.
export function releaseYear(r: ReviewIndexEntry): number | null {
  const date = releaseDateFor(r.id) ?? r.factbox?.norgespremiere ?? null;
  return date ? Number(date.slice(0, 4)) || null : null;
}

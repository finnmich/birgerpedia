// Build-time data shaping. Splits the processed dataset into:
//
//   src/_data/enrichment.json      build-time only (NOT shipped)
//                                  full TMDB enrichment, used by review-detail SSG
//   public/data/reviews.json       slim per-record list — only fields the
//                                  reviews-index UI actually needs
//   public/data/stats.json         pre-computed aggregates for /stats so it
//                                  doesn't refetch & recompute the full corpus
//   public/data/tmdb-ratings.json  {id: {v, c}} for the scatter plot
//
// Run by `npm run prebuild` and `npm run predev`.

import { mkdir, copyFile, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isConfidentMatch, heldTmdbId } from '../src/lib/tmdb-match.mjs';
import { hasPersonPage } from '../src/lib/people-policy.mjs';
import { fromTen, fromHundred, MIN_YEAR_N } from '../src/lib/consensus.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC  = resolve(ROOT, '..', 'data', 'processed');
const ENR_SRC = resolve(SRC, 'enrichment');
const IMDB_RATINGS_PATH = resolve(SRC, 'imdb-ratings.json');
const OMDB_RATINGS_PATH = resolve(SRC, 'omdb-ratings.json');
// Committed snapshot of the TMDB enrichment aggregate. Lives in data/processed/
// so the workflow can commit it, unlike the gitignored per-review files in
// data/processed/enrichment/. This is the file enrich-tmdb.mjs reads as its
// cold-start skip-list, and the file sync-data reads as a baseline before
// merging in any fresh per-review enrichments.
const TMDB_SNAPSHOT_PATH = resolve(SRC, 'tmdb-enrichment.json');
// Hand-verified TMDB matches (see the file's own note).
const TMDB_OVERRIDES_PATH = resolve(ROOT, '..', 'data', 'tmdb-overrides.json');
const PUB = resolve(ROOT, 'public', 'data');
const INTERNAL = resolve(ROOT, 'src', '_data');

await mkdir(PUB, { recursive: true });
await mkdir(INTERNAL, { recursive: true });

// ----- helpers used by trimReview below -----
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(s) {
  if (!s) return s;
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const cp = code[1] === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : m;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? m;
  });
}
function slugifyForReview(name, id) {
  const tail = String(id).split('.').at(-1) ?? id;
  const ascii = String(name ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${ascii || 'review'}-${tail}`;
}

// ----- 0. Load the committed enrichment snapshot -----
// Needed by BOTH the same-day dedupe (tmdbId lookup) and the aggregate
// build below. On push-triggered CI builds the Actions cache is not
// restored, so data/processed/enrichment/ doesn't exist — the snapshot
// is the only TMDB data available and everything must degrade to it,
// not to "no enrichment at all".
let enrichment = {};
try { enrichment = JSON.parse(await readFile(TMDB_SNAPSHOT_PATH, 'utf8')); } catch {}
const snapshotKeys = new Set(Object.keys(enrichment));

// enrich-tmdb.mjs re-fetches any match that disagrees with a pin in
// data/tmdb-overrides.json, but a per-review file or snapshot entry from
// before the pin must never ship in the meantime: no data beats the wrong
// film. The snapshot is scrubbed here; per-review files as they're read.
let tmdbOverrides = {};
try { tmdbOverrides = JSON.parse(await readFile(TMDB_OVERRIDES_PATH, 'utf8')).overrides ?? {}; } catch {}
const contradictsPin = (id, e) => id in tmdbOverrides && heldTmdbId(e) !== tmdbOverrides[id].tmdbId;
for (const id of Object.keys(tmdbOverrides)) {
  if (enrichment[id] && contradictsPin(id, enrichment[id])) enrichment[id] = { miss: true };
}

// ----- 1. Trim the per-record list shipped to /reviews -----
const reviewsRaw = JSON.parse(await readFile(resolve(SRC, 'reviews.json'), 'utf8'));
// Same-day dedupe runs BEFORE we trim, since it needs the enrichment lookup
// for TMDB ids. The dropped ids are also written to a small audit file so
// you can see what was removed and why on every build.
const dedupeResult = await dedupeSameDay(reviewsRaw);
// NOTE: the slim list itself is built AFTER the enrichment aggregate below —
// trimReview backfills new-CMS factbox gaps from TMDB (see there).
if (dedupeResult.droppedIds.size) {
  await writeFile(resolve(INTERNAL, 'dedupe-audit.json'), JSON.stringify(dedupeResult.audit, null, 2));
  console.log(`[sync] dedupe details → src/_data/dedupe-audit.json`);
}
// Always write the dropped-ids list (possibly empty) so lib/data.ts has a
// stable file to read against. Without this, SSG would still generate the
// duplicate review-detail pages even though /reviews omits them.
await writeFile(resolve(INTERNAL, 'dropped-ids.json'), JSON.stringify([...dedupeResult.droppedIds]));

// NRK republishes and verified reprints folded into their original by
// build-dataset.mjs had pages of their own until then, and so did same-day
// duplicates until the dedupe above dropped them; astro.config.mjs turns
// this into redirects so those URLs land on the copy that stays. A republish
// with no original in the dex is its own record (entry id = record id) and
// needs none.
const redirects = {};
for (const r of dedupeResult.kept) {
  for (const e of r.republished ?? []) {
    if (e.id !== r.id) redirects[`/reviews/${slugify(e)}`] = `/reviews/${slugify(r)}/`;
  }
}
const folded = Object.keys(redirects).length;
const byIdRaw = new Map(reviewsRaw.map((r) => [r.id, r]));
for (const { kept, dropped } of dedupeResult.audit) {
  const keep = byIdRaw.get(kept.id);
  for (const d of dropped) redirects[`/reviews/${slugify(byIdRaw.get(d.id))}`] = `/reviews/${slugify(keep)}/`;
}
// Old slugs of reviews whose name was fixed later (data/renamed-slugs.json).
let renamed = 0;
try {
  const { slugs } = JSON.parse(await readFile(resolve(ROOT, '..', 'data', 'renamed-slugs.json'), 'utf8'));
  for (const [from, id] of Object.entries(slugs ?? {})) {
    const r = byIdRaw.get(id);
    if (!r) { console.warn(`[sync] renamed-slugs: ${id} not in the dex, ${from} skipped`); continue; }
    const to = `/reviews/${slugify(r)}/`;
    if (`${from}/` !== to) { redirects[from] = to; renamed++; }
  }
} catch { /* no renamed-slugs file */ }
await writeFile(resolve(INTERNAL, 'redirects.json'), JSON.stringify(redirects, null, 2));
console.log(`[sync] redirects.json — ${folded} folded republishes/reprints, ${Object.keys(redirects).length - folded - renamed} same-day duplicates, ${renamed} renamed`);

// Read enrichment from per-review files for the TMDB lookup the dedupe needs.
// This is the same source aggregated below; we read it once early.
async function dedupeSameDay(reviews) {
  // Build {reviewId → tmdbId}: snapshot baseline first (always present on
  // CI), then per-review enrichment files override where they exist.
  // Without the snapshot baseline, push-triggered CI builds (no Actions
  // cache → no per-review files) silently skipped dedupe entirely.
  const tmdbOf = new Map();
  for (const [id, e] of Object.entries(enrichment)) {
    if (!e?.miss && e?.tmdbId) tmdbOf.set(id, e.tmdbId);
  }
  try {
    const enrFiles = await readdir(ENR_SRC);
    for (const f of enrFiles) {
      if (!f.endsWith('.json') || f.startsWith('_')) continue;
      try {
        const raw = JSON.parse(await readFile(resolve(ENR_SRC, f), 'utf8'));
        if (raw?.miss || contradictsPin(raw.reviewId, raw)) continue;
        const tmdbId = raw?.match?.tmdbId;
        if (tmdbId && raw.reviewId) tmdbOf.set(raw.reviewId, tmdbId);
      } catch {}
    }
  } catch { /* no per-review files (CI push build) — snapshot covers it */ }

  // Group by (tmdbId, publishedDay). Only act when 2+ records collide.
  const groups = new Map();
  for (const r of reviews) {
    const t = tmdbOf.get(r.id);
    if (!t) continue;
    const day = (r.publishedAt ?? '').slice(0, 10);
    const key = `${t}::${day}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  const droppedIds = new Set();
  const audit = [];
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    // Pick canonical: the one carrying NRK republish notes (its page shows
    // them and their old URLs redirect to it), then a rated one (one copy
    // of «Nord» lost its terningkast), then non-placeholder headline, then
    // lowest id (stable).
    const ranked = [...group].sort((a, b) => {
      if (!a.republished !== !b.republished) return a.republished ? -1 : 1;
      if ((a.rating == null) !== (b.rating == null)) return a.rating == null ? 1 : -1;
      const aPh = isPlaceholderHeadline(a) ? 1 : 0;
      const bPh = isPlaceholderHeadline(b) ? 1 : 0;
      if (aPh !== bPh) return aPh - bPh;            // non-placeholder first
      return (a.id ?? '').localeCompare(b.id ?? ''); // stable tie-break
    });
    const [keep, ...drop] = ranked;
    audit.push({
      tmdbId: key.split('::')[0],
      day: key.split('::')[1],
      kept: { id: keep.id, headline: keep.headline },
      dropped: drop.map((r) => ({ id: r.id, headline: r.headline })),
    });
    for (const r of drop) droppedIds.add(r.id);
  }

  return { kept: reviews.filter((r) => !droppedIds.has(r.id)), droppedIds, audit };
}

function isPlaceholderHeadline(r) {
  const h = (r.headline ?? '').trim().toLowerCase();
  if (!h) return true;
  const n = (r.name ?? '').trim().toLowerCase();
  return h === n;        // "Civil War" / "Civil War" → placeholder
}

function trimReview(r, enr) {
  const fb = r.factbox ?? {};
  // NRK's new CMS (May 2026+, /artikkel/ pages, slug ids) dropped the
  // factbox entirely — director/cast/runtime no longer exist at the NRK
  // source. Backfill those from TMDB for new-CMS records only; legacy
  // factboxes stay verbatim-NRK. Gated on match confidence so a wrong
  // TMDB match can't inject people into credits/people pages.
  const isNewCms = !/^\d+\./.test(String(r.id));
  const t = isNewCms && isConfidentMatch(enr) ? enr : null;
  const out = {
    id: r.id,
    name: decodeEntities(r.name),
    type: r.type,
    rating: r.rating,
    publishedAt: r.publishedAt,
    headline: r.headline ?? null,
    originalTitle: r.originalTitle ? decodeEntities(r.originalTitle) : null,
    // pre-computed from the RAW (still-encoded) name so URLs already in the
    // wild (e.g. /reviews/god-039-s-own-country-17230143) keep resolving.
    slug: slugifyForReview(r.name, r.id),
    image: r.image ?? null,
    platform: r.platform ?? null,
    // Only the exceptions ship — ~2,600 "nb"s would just bloat the index.
    ...(r.language && r.language !== 'nb' ? { language: r.language } : {}),
    factbox: {
      regi: fb.regi ?? t?.crew?.director?.name ?? null,
      serieskaper: fb.serieskaper ?? (t?.crew?.creators?.length ? t.crew.creators.join(', ') : null),
      skuespillere: fb.skuespillere ?? (t?.cast?.length ? t.cast.map((c) => c.name) : null),
      sjanger: fb.sjanger ?? null,
      lengdeMinutes: fb.lengdeMinutes ?? t?.runtime ?? null,
      aldersgrense: fb.aldersgrense ?? null,
      norgespremiere: fb.norgespremiere ?? null,
      land: fb.land ?? null,
      distributor: fb.distributor ?? null,
    },
  };
  // Production countries as ISO codes. NRK's factbox `land` is empty across
  // the corpus, so this is TMDB-only — and confidence-gated for every
  // record, old or new, since a wrong match would misfile the film.
  // Omitted when empty; readers default to [].
  const countries = isConfidentMatch(enr) ? enr.productionCountryCodes ?? [] : [];
  if (countries.length) out.countries = countries;
  return out;
}

// Snapshot entries written before `productionCountryCodes` existed, and
// whose raw file isn't on this machine, only have English names. Fill
// their codes from the name→code pairs every other entry already carries.
// Once written back to the snapshot this is a no-op.
function backfillCountryCodes(enr) {
  const codeOf = new Map();
  for (const e of Object.values(enr)) {
    const codes = e?.productionCountryCodes, names = e?.productionCountries;
    if (codes && names && codes.length === names.length) {
      e.productionCountries.forEach((name, i) => codeOf.set(name, codes[i]));
    }
  }
  for (const e of Object.values(enr)) {
    if (!e || e.miss || e.productionCountryCodes) continue;
    e.productionCountryCodes = (e.productionCountries ?? []).map((n) => codeOf.get(n)).filter(Boolean);
  }
}

// ----- 2. Aggregate full enrichment for build-time SSG only -----
//
// Start from the committed snapshot (loaded in step 0 — so CI cold-starts
// with empty caches still have data to render), then merge in any fresh
// per-review files from data/processed/enrichment/* (which only exist for
// reviews enriched on this machine since the last commit). Fresh files
// override the snapshot — they're newer and authoritative. A missing
// directory (push-triggered CI build, no Actions cache) just means zero
// fresh files — the snapshot alone is still written out for SSG.
{
  let files = [];
  try { files = await readdir(ENR_SRC); }
  catch { console.log('[sync] no per-review enrichment dir — using committed snapshot only'); }
  let hits = 0, misses = 0;
  for (const f of files) {
    if (!f.endsWith('.json') || f.startsWith('_')) continue;
    let raw;
    try { raw = JSON.parse(await readFile(resolve(ENR_SRC, f), 'utf8')); } catch { continue; }
    if (contradictsPin(raw.reviewId, raw)) continue;
    if (raw.miss || !raw.tmdb) {
      enrichment[raw.reviewId] = { miss: true };
      misses++;
      continue;
    }
    const t = raw.tmdb;
    const credits = t.credits ?? {};
    const crew = Array.isArray(credits.crew) ? credits.crew : [];
    const cast = Array.isArray(credits.cast) ? credits.cast : [];

    const dir = crew.find((c) => c.job === 'Director');
    const writer = crew.find((c) => c.job === 'Writer' || c.job === 'Screenplay');
    const dop = crew.find((c) => c.job === 'Director of Photography');
    const composer = crew.find((c) => c.job === 'Original Music Composer' || c.job === 'Music');
    const editor = crew.find((c) => c.job === 'Editor');

    const slimCast = cast.slice(0, 12).map((c) => ({
      name: c.name,
      character: c.character,
      profile: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : null,
    }));
    const ext = t.external_ids ?? {};

    // Norwegian streaming/rent/buy options — TMDB sources from JustWatch.
    // Only the NO bucket is shipped; sort by display_priority so the
    // most-relevant logos render first.
    const wp = t['watch/providers'];
    const hasProvidersBlock = wp != null;
    const wpNO = wp?.results?.NO ?? null;
    const trimProvider = (p) => ({
      id: p.provider_id,
      name: p.provider_name,
      logo: p.logo_path ? `https://image.tmdb.org/t/p/original${p.logo_path}` : null,
      priority: p.display_priority ?? 999,
    });
    const sortByPriority = (arr) => [...arr].sort((a, b) => a.priority - b.priority);
    const watchProvidersNO = wpNO ? {
      flatrate: sortByPriority((wpNO.flatrate ?? []).map(trimProvider)),
      ads: sortByPriority((wpNO.ads ?? []).map(trimProvider)),
      rent: sortByPriority((wpNO.rent ?? []).map(trimProvider)),
      buy: sortByPriority((wpNO.buy ?? []).map(trimProvider)),
      link: wpNO.link ?? null,
    } : null;
    // If every bucket is empty, treat as no data so the UI can skip the section.
    const hasAnyProvider = watchProvidersNO && (
      watchProvidersNO.flatrate.length || watchProvidersNO.ads.length ||
      watchProvidersNO.rent.length || watchProvidersNO.buy.length
    );

    enrichment[raw.reviewId] = {
      mediaType: raw.match?.mediaType ?? null,
      tmdbId: raw.match?.tmdbId ?? t.id ?? null,
      confidence: raw.match?.confidence ?? null,
      title: t.title ?? t.name ?? null,
      originalTitle: t.original_title ?? t.original_name ?? null,
      releaseDate: t.release_date ?? t.first_air_date ?? null,
      runtime: t.runtime ?? (t.episode_run_time?.[0]) ?? null,
      tagline: t.tagline ?? null,
      overview: t.overview ?? null,
      genres: (t.genres ?? []).map((g) => g.name),
      keywords: (t.keywords?.keywords ?? t.keywords?.results ?? []).slice(0, 10).map((k) => k.name),
      poster: t.poster_path ? `https://image.tmdb.org/t/p/w500${t.poster_path}` : null,
      backdrop: t.backdrop_path ? `https://image.tmdb.org/t/p/w1280${t.backdrop_path}` : null,
      voteAverage: t.vote_average ?? null,
      voteCount: t.vote_count ?? null,
      popularity: t.popularity ?? null,
      budget: t.budget ?? null,
      revenue: t.revenue ?? null,
      productionCompanies: (t.production_companies ?? []).slice(0, 6).map((c) => c.name),
      productionCountries: (t.production_countries ?? []).map((c) => c.name),
      productionCountryCodes: (t.production_countries ?? []).map((c) => c.iso_3166_1).filter(Boolean),
      spokenLanguages: (t.spoken_languages ?? []).map((l) => l.english_name ?? l.name),
      crew: {
        director: dir ? { name: dir.name, profile: dir.profile_path ? `https://image.tmdb.org/t/p/w185${dir.profile_path}` : null } : null,
        writer: writer?.name ?? null,
        dop: dop?.name ?? null,
        composer: composer?.name ?? null,
        editor: editor?.name ?? null,
        // TV-series creators (top-level on TMDB tv detail, not in credits).
        // Used as the serieskaper fallback for new-CMS reviews.
        creators: (t.created_by ?? []).map((c) => c.name),
      },
      cast: slimCast,
      external: { imdb: ext.imdb_id ?? null, wikidata: ext.wikidata_id ?? null, instagram: ext.instagram_id ?? null },
      collection: t.belongs_to_collection ? {
        id: t.belongs_to_collection.id, name: t.belongs_to_collection.name,
        poster: t.belongs_to_collection.poster_path ? `https://image.tmdb.org/t/p/w500${t.belongs_to_collection.poster_path}` : null,
      } : null,
      // Snapshot fallback handles the cold-cache case (CI cache miss → raw
      // file has no watch/providers block at all). When the block IS present
      // but NO bucket is empty, the refresh has confirmed there's no
      // Norwegian availability — respect that and clear the snapshot, so
      // films that have left every NO platform stop showing stale chips.
      watchProvidersNO: hasProvidersBlock
        ? (hasAnyProvider ? watchProvidersNO : null)
        : (enrichment[raw.reviewId]?.watchProvidersNO ?? null),
    };
    hits++;
  }
  backfillCountryCodes(enrichment);
  await writeFile(resolve(INTERNAL, 'enrichment.json'), JSON.stringify(enrichment));
  // Mirror the build-time aggregate to the committable snapshot location.
  // That way the daily workflow can git-add a single fresh JSON that next
  // run will read as its skip-list + render-data baseline.
  await writeFile(TMDB_SNAPSHOT_PATH, JSON.stringify(enrichment));
  // Also remove any old copy from public/ that older builds left behind.
  await rm(resolve(PUB, 'enrichment.json'), { force: true });
  console.log(
    `[sync] enrichment — ${hits} fresh hits + ${misses} fresh misses, ` +
    `${snapshotKeys.size} from committed snapshot ` +
    `→ ${Object.keys(enrichment).length} total entries written to ` +
    `src/_data/enrichment.json + data/processed/tmdb-enrichment.json`,
  );
}

// ----- 2b. Slim per-record list (deferred from step 1) -----
// Built after the enrichment aggregate so trimReview can backfill
// new-CMS factbox gaps (regi/skuespillere/lengde) from TMDB.
// Chronological review number, mirroring src/lib/data.ts: sort a copy
// newest-first, then count from the oldest (№ 1) up to the newest. Built as
// an id→no map so the emitted array keeps its existing order, and so the
// client never has to derive the number from a row's position — that's what
// made the index list disagree with the review pages.
const chronoNo = new Map(
  [...dedupeResult.kept]
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
    .map((r, i, arr) => [r.id, arr.length - i]),
);
const slim = dedupeResult.kept.map((r) => ({
  ...trimReview(r, enrichment[r.id]),
  no: chronoNo.get(r.id) ?? 0,
}));
await writeFile(resolve(PUB, 'reviews.json'), JSON.stringify(slim));
console.log(`[sync] reviews.json (slim) — ${slim.length} records (dropped ${dedupeResult.droppedIds.size} same-day dupes), ${kb(JSON.stringify(slim).length)}`);

// ----- 3a. tmdb-ratings.json (for scatter plot) -----
const tmdbRatings = {};
for (const [id, e] of Object.entries(enrichment)) {
  if (e.miss) continue;
  if (e.voteAverage != null && e.voteCount && e.voteCount >= 10) {
    tmdbRatings[id] = { v: e.voteAverage, c: e.voteCount };
  }
}
await writeFile(resolve(PUB, 'tmdb-ratings.json'), JSON.stringify(tmdbRatings));
console.log(`[sync] tmdb-ratings.json — ${Object.keys(tmdbRatings).length} entries, ${kb(JSON.stringify(tmdbRatings).length)}`);

// ----- 3b. external-ratings.json (IMDb + Rotten Tomatoes + Metacritic) -----
// Built from imdb-ratings.json (script fetch-imdb-ratings.mjs) and
// omdb-ratings.json (script fetch-omdb.mjs). Either may be absent during
// early-stage builds; the merge just emits whatever is available.
let imdbLookup = {};
try { imdbLookup = JSON.parse(await readFile(IMDB_RATINGS_PATH, 'utf8')); } catch {}
let omdbLookup = {};
try { omdbLookup = JSON.parse(await readFile(OMDB_RATINGS_PATH, 'utf8')); } catch {}

const externalRatings = {};
for (const [reviewId, e] of Object.entries(enrichment)) {
  if (e.miss) continue;
  const imdb = e.external?.imdb;
  if (!imdb) continue;
  const i = imdbLookup[imdb];
  const o = omdbLookup[imdb];
  const row = {};
  // Prefer the IMDb dataset's rating (canonical) over OMDb's cached IMDb rating.
  if (i?.rating != null) { row.imdb = i.rating; row.imdbVotes = i.votes ?? null; }
  else if (o?.imdbRating != null) { row.imdb = o.imdbRating; row.imdbVotes = o.imdbVotes ?? null; }
  if (o?.rt != null) row.rt = o.rt;
  if (o?.metacritic != null) row.mc = o.metacritic;
  if (Object.keys(row).length) externalRatings[reviewId] = row;
}
await writeFile(resolve(PUB, 'external-ratings.json'), JSON.stringify(externalRatings));
const withImdb = Object.values(externalRatings).filter((r) => r.imdb != null).length;
const withRt = Object.values(externalRatings).filter((r) => r.rt != null).length;
const withMc = Object.values(externalRatings).filter((r) => r.mc != null).length;
console.log(`[sync] external-ratings.json — ${Object.keys(externalRatings).length} entries (${withImdb} IMDb, ${withRt} RT, ${withMc} Metacritic), ${kb(JSON.stringify(externalRatings).length)}`);

// ----- 4. Pre-computed stats aggregate for /stats -----
const stats = computeStats(slim, tmdbRatings, enrichment, externalRatings);
await writeFile(resolve(PUB, 'stats.json'), JSON.stringify(stats));
// The front and about pages only need the gap and its per-year rows; give
// them a tiny file instead of making every build parse the full aggregate. Their copy
// depends on it, so no matched ratings at all means the inputs are broken.
if (!stats.consensus.overall) throw new Error('[sync] no konsensus rows — are the TMDB/IMDb/OMDb ratings missing?');
await writeFile(resolve(INTERNAL, 'consensus.json'), JSON.stringify({ overall: stats.consensus.overall, perYear: stats.consensus.perYear }));
console.log(`[sync] stats.json (full aggregate) — ${kb(JSON.stringify(stats).length)}`);

// ----- 5. people.json — slim person index for the global search palette -----
const people = computePeopleIndex(slim, enrichment);
await writeFile(resolve(PUB, 'people.json'), JSON.stringify(people));
console.log(`[sync] people.json — ${people.length} entries, ${kb(JSON.stringify(people).length)}`);

function computeStats(reviews, tmdb, enrichment, externalRatings) {
  const yearOf = (r) => Number(r.publishedAt?.slice(0, 4)) || 0;
  const slugOf = (r) => slugify(r);
  const meanOf = (xs) => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
  const r2 = (x) => Math.round(x * 100) / 100;

  const total = reviews.length;
  const rated = reviews.filter((r) => r.rating != null);
  const avg = rated.length ? rated.reduce((s, r) => s + (r.rating ?? 0), 0) / rated.length : 0;

  const ratingHist = [0,0,0,0,0,0];
  for (const r of rated) if (r.rating >= 1 && r.rating <= 6) ratingHist[r.rating - 1]++;

  // per year
  const yearMap = new Map();
  for (const r of reviews) {
    const y = yearOf(r); if (!y) continue;
    const cur = yearMap.get(y) ?? { n: 0, sum: 0, rated: 0, byRating: [0,0,0,0,0,0] };
    cur.n++;
    if (r.rating != null) {
      cur.sum += r.rating; cur.rated++;
      if (r.rating >= 1 && r.rating <= 6) cur.byRating[r.rating - 1]++;
    }
    yearMap.set(y, cur);
  }
  const reviewsPerYear = [...yearMap.entries()].sort((a, b) => a[0] - b[0])
    .map(([year, v]) => ({ year, n: v.n, rated: v.rated, avg: v.rated ? v.sum / v.rated : null, byRating: v.byRating }));

  // decade ledger
  const decMap = new Map();
  for (const r of reviews) {
    const y = yearOf(r); if (!y) continue;
    const d = Math.floor(y / 10) * 10;
    const cur = decMap.get(d) ?? { n: 0, sum: 0, rated: 0, sixes: 0, ones: 0 };
    cur.n++;
    if (r.rating != null) {
      cur.sum += r.rating; cur.rated++;
      if (r.rating === 6) cur.sixes++;
      if (r.rating === 1) cur.ones++;
    }
    decMap.set(d, cur);
  }
  const decades = [...decMap.entries()].sort((a, b) => a[0] - b[0])
    .map(([decade, v]) => ({ decade, n: v.n, avg: v.rated ? v.sum / v.rated : null, sixes: v.sixes, ones: v.ones }));

  // top directors (incl. serieskaper)
  const credMap = new Map();
  for (const r of reviews) {
    const v = r.factbox?.regi ?? r.factbox?.serieskaper;
    if (!v) continue;
    for (const name of String(v).split(/\s+og\s+/)) {
      const k = name.trim();
      if (!k) continue;
      const cur = credMap.get(k) ?? { n: 0, sum: 0, rated: 0 };
      cur.n++;
      if (r.rating != null) { cur.sum += r.rating; cur.rated++; }
      credMap.set(k, cur);
    }
  }
  const topDirectors = [...credMap.entries()]
    .filter(([, v]) => v.n >= 3)
    .map(([name, v]) => ({ name, slug: personSlug(name), n: v.n, avg: v.rated ? v.sum / v.rated : null }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 18);

  // genres
  const gMap = new Map();
  for (const r of reviews)
    for (const g of r.factbox?.sjanger ?? []) {
      const k = g.toLowerCase().trim();
      if (!k) continue;
      const cur = gMap.get(k) ?? { n: 0, sum: 0, rated: 0 };
      cur.n++;
      if (r.rating != null) { cur.sum += r.rating; cur.rated++; }
      gMap.set(k, cur);
    }
  const topGenres = [...gMap.entries()]
    .map(([key, v]) => ({ key, n: v.n, avg: v.rated ? v.sum / v.rated : null }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 24);

  // scatter (Birger × TMDB)
  const scatter = [];
  for (const r of reviews) {
    if (r.rating == null) continue;
    const t = tmdb[r.id];
    if (!t) continue;
    scatter.push({
      id: r.id,
      slug: slugOf(r),
      name: r.name,
      birger: r.rating,
      tmdb: Math.round(t.v * 100) / 100,
      // Gap in pips, on the same scale as the konsensus section.
      diff: r2(r.rating - fromTen(t.v)),
    });
  }

  // scatter (Birger × IMDb) — points share an `id` so we can cross-reference.
  const scatterImdb = [];
  for (const r of reviews) {
    if (r.rating == null) continue;
    const e = externalRatings?.[r.id];
    if (!e || e.imdb == null) continue;
    scatterImdb.push({
      id: r.id,
      slug: slugOf(r),
      name: r.name,
      birger: r.rating,
      imdb: Math.round(e.imdb * 100) / 100,
      votes: e.imdbVotes ?? null,
      diff: r2(r.rating - fromTen(e.imdb)),
    });
  }

  // scatter (Birger × Rotten Tomatoes) — RT is 0..100, normalize Birger to same.
  // Stays in percent on purpose: RT is a share of positive reviews, not a
  // grade, so it doesn't go through lib/consensus.mjs like the others.
  const scatterRt = [];
  for (const r of reviews) {
    if (r.rating == null) continue;
    const e = externalRatings?.[r.id];
    if (!e || e.rt == null) continue;
    const birgerPct = ((r.rating - 1) / 5) * 100;
    scatterRt.push({
      id: r.id,
      slug: slugOf(r),
      name: r.name,
      birger: r.rating,
      rt: e.rt,
      diff: Math.round((birgerPct - e.rt) * 100) / 100,
    });
  }

  // scatter (Birger × Metacritic)
  const scatterMc = [];
  for (const r of reviews) {
    if (r.rating == null) continue;
    const e = externalRatings?.[r.id];
    if (!e || e.mc == null) continue;
    scatterMc.push({ id: r.id, slug: slugOf(r), name: r.name, birger: r.rating, mc: e.mc });
  }

  // Cross-source averages by Birger rating bucket — "when Birger gives a 6,
  // what does IMDb / RT / Metacritic typically say?"
  const ratingBuckets = {};
  for (let b = 1; b <= 6; b++) {
    const subset = reviews.filter((r) => r.rating === b);
    const tmdbVals = subset.map((r) => tmdb[r.id]?.v).filter((x) => x != null);
    const imdbVals = subset.map((r) => externalRatings?.[r.id]?.imdb).filter((x) => x != null);
    const rtVals = subset.map((r) => externalRatings?.[r.id]?.rt).filter((x) => x != null);
    const mcVals = subset.map((r) => externalRatings?.[r.id]?.mc).filter((x) => x != null);
    ratingBuckets[b] = {
      n: subset.length,
      tmdb: tmdbVals.length ? Math.round(meanOf(tmdbVals) * 100) / 100 : null,
      imdb: imdbVals.length ? Math.round(meanOf(imdbVals) * 100) / 100 : null,
      rt: rtVals.length ? Math.round(meanOf(rtVals)) : null,
      mc: mcVals.length ? Math.round(meanOf(mcVals)) : null,
      tmdbN: tmdbVals.length,
      imdbN: imdbVals.length,
      rtN: rtVals.length,
      mcN: mcVals.length,
    };
  }

  // Birger vs. "konsensus" (scaling and rationale in src/lib/consensus.mjs).
  // A film's consensus is the mean of whichever of Metacritic, IMDb and TMDB
  // it has; Birger's average is taken over the same films.
  const gap = (rows) => {
    if (!rows.length) return null;
    const b = meanOf(rows.map((x) => x.b)), c = meanOf(rows.map((x) => x.c));
    // Diff from the rounded averages, so the shown numbers always add up.
    return { n: rows.length, birger: r2(b), consensus: r2(c), diff: r2(r2(b) - r2(c)) };
  };
  const consRows = [];
  for (const r of rated) {
    const e = externalRatings?.[r.id] ?? {};
    const die = [
      e.mc != null ? fromHundred(e.mc) : null,
      e.imdb != null ? fromTen(e.imdb) : null,
      tmdb[r.id] ? fromTen(tmdb[r.id].v) : null,
    ].filter((x) => x != null);
    if (die.length) consRows.push({ b: r.rating, c: meanOf(die), y: yearOf(r) });
  }
  const consensus = {
    overall: gap(consRows),
    // The scatter arrays above already hold each source's matched films.
    bySource: {
      mc: gap(scatterMc.map((p) => ({ b: p.birger, c: fromHundred(p.mc) }))),
      imdb: gap(scatterImdb.map((p) => ({ b: p.birger, c: fromTen(p.imdb) }))),
      tmdb: gap(scatter.map((p) => ({ b: p.birger, c: fromTen(p.tmdb) }))),
    },
    perYear: [...Map.groupBy(consRows.filter((x) => x.y), (x) => x.y)]
      .sort((a, b) => a[0] - b[0])
      .filter(([, rows]) => rows.length >= MIN_YEAR_N)
      .map(([year, rows]) => ({ year, ...gap(rows) })),
    // RT is "share of critics positive", so compare it with Birger's own
    // share of positive (4+) reviews on the same films instead.
    rt: scatterRt.length ? {
      n: scatterRt.length,
      birgerPositive: Math.round((scatterRt.filter((p) => p.birger >= 4).length / scatterRt.length) * 100),
      rtAvg: Math.round(meanOf(scatterRt.map((p) => p.rt))),
    } : null,
  };

  // year × rating heatmap
  const heatmapYears = reviewsPerYear.map((x) => x.year);
  const heatmap = { years: heatmapYears, byRating: reviewsPerYear.map((x) => x.byRating) };

  // headline word analysis
  const STOPWORDS = new Set('og i en et som er for av at det med på til den de har var er ikke har men eller etter mot fra også så bare hva hvem hvor hvorfor da når sin sitt seg the a an is are be of to in for and or but with this that not no but yet still much very less few many one two three four five ja nei jo nok seg sin sitt sine hans hennes deres dere meg deg blir bli ble blitt alle noen hver hvert her dit der opp ned ut inn første andre tredje ny nye nytt god gode godt bra kan skal vil må veldig svært ganske ennå litt mye mer mest over under noen få mange noe alt én ett to tre fire fem seks syv åtte ni ti'.split(/\s+/));
  const wMap = new Map();
  for (const r of reviews) {
    if (!r.headline || r.rating == null) continue;
    const tokens = r.headline.toLowerCase()
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[«»"'.,!?:;()—–…]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 4 && !STOPWORDS.has(t) && !/^\d/.test(t));
    for (const t of new Set(tokens)) {
      const cur = wMap.get(t) ?? { count: 0, sum: 0 };
      cur.count++; cur.sum += r.rating;
      wMap.set(t, cur);
    }
  }
  const words = [...wMap.entries()]
    .filter(([, v]) => v.count >= 4)              // surface richer vocabulary
    .map(([token, v]) => ({ token, count: v.count, avg: Math.round((v.sum / v.count) * 1000) / 1000 }))
    .sort((a, b) => b.count - a.count);

  // type counts
  const types = { Movie: 0, TVSeries: 0, Game: 0 };
  for (const r of reviews) {
    if (r.type === 'Movie') types.Movie++;
    else if (r.type === 'TVSeries') types.TVSeries++;
    else if (r.type === 'Game' || r.type === 'VideoGame') types.Game++;
  }

  // ----- "Fun lists" — top-N tallies over various dimensions -----

  // Helper: tally a (key → {n, sum, rated, slug?}) map into a sorted top-N
  // array of { key, n, avg, slug }, optionally with a min-N gate.
  const avgOf = (v) => (v.rated ? Math.round((v.sum / v.rated) * 1000) / 1000 : null);
  const collect = (rows, opts = {}) => {
    const minN = opts.minN ?? 3;
    const limit = opts.limit ?? 18;
    const sortBy = opts.sortBy ?? 'n';        // 'n' | 'avg-desc' | 'avg-asc'
    const arr = [...rows.entries()]
      .filter(([, v]) => v.n >= minN)
      .map(([key, v]) => ({
        key, n: v.n,
        avg: avgOf(v),
        ...(opts.withHist ? { hist: v.hist } : {}),
        ...(opts.withSlug ? { slug: personSlug(key) } : {}),
        ...(opts.profileFor ? { profile: opts.profileFor.get(key) ?? null } : {}),
      }));
    if (sortBy === 'avg-desc') arr.sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1) || b.n - a.n);
    else if (sortBy === 'avg-asc') arr.sort((a, b) => (a.avg ?? 99) - (b.avg ?? 99) || b.n - a.n);
    else arr.sort((a, b) => b.n - a.n);
    return arr.slice(0, limit);
  };

  // Per-review tally helpers
  const tallyByName = (extract) => {
    const m = new Map();
    for (const r of reviews) {
      for (const name of extract(r)) {
        const k = name.trim();
        if (!k) continue;
        const cur = m.get(k) ?? { n: 0, sum: 0, rated: 0, hist: [0, 0, 0, 0, 0, 0] };
        cur.n++;
        if (r.rating != null) { cur.sum += r.rating; cur.rated++; cur.hist[r.rating - 1]++; }
        m.set(k, cur);
      }
    }
    return m;
  };
  // {n, avg, hist} for a single tally bucket (or an empty one).
  const summarize = (v) => v
    ? { n: v.n, avg: avgOf(v), hist: v.hist }
    : { n: 0, avg: null, hist: [0, 0, 0, 0, 0, 0] };

  // Profile photos collected from TMDB enrichment so person rankings can
  // show a portrait. Same case-insensitive trick as lib/people.ts.
  const profileExact = new Map();
  const profileFold = new Map();
  const fold = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').trim();
  if (enrichment) {
    for (const e of Object.values(enrichment)) {
      if (!e || e.miss) continue;
      if (e.crew?.director?.profile && e.crew.director.name) {
        if (!profileExact.has(e.crew.director.name)) profileExact.set(e.crew.director.name, e.crew.director.profile);
        const k = fold(e.crew.director.name);
        if (k && !profileFold.has(k)) profileFold.set(k, e.crew.director.profile);
      }
      for (const c of e.cast ?? []) {
        if (c.profile && c.name) {
          if (!profileExact.has(c.name)) profileExact.set(c.name, c.profile);
          const k = fold(c.name);
          if (k && !profileFold.has(k)) profileFold.set(k, c.profile);
        }
      }
    }
  }
  // Single lookup helper
  const profileFor = new Map();   // key (raw name) → URL
  const lookupProfile = (name) => profileExact.get(name) ?? profileFold.get(fold(name)) ?? null;
  // We pre-populate after we know which names to ask for, but for `collect()`
  // it's easier to prebuild on the fly per list:
  const profilesFor = (names) => {
    const m = new Map();
    for (const name of names) {
      const url = lookupProfile(name);
      if (url) m.set(name, url);
    }
    return m;
  };

  // ----- Cast / actors (NRK skuespillere + TMDB cast) -----
  const actorMap = tallyByName((r) => {
    const out = [];
    for (const n of r.factbox?.skuespillere ?? []) out.push(n);
    const e = enrichment?.[r.id];
    if (e && !e.miss) for (const c of e.cast ?? []) out.push(c.name);
    return out;
  });
  // Dedupe per-(name, review) so an actor double-counted (NRK and TMDB) isn't
  // double-counted in the totals.
  const dedupActor = new Map();
  for (const r of reviews) {
    const seen = new Set();
    const all = [];
    for (const n of r.factbox?.skuespillere ?? []) all.push(n);
    const e = enrichment?.[r.id];
    if (e && !e.miss) for (const c of e.cast ?? []) all.push(c.name);
    for (const n of all) {
      const key = (n ?? '').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const cur = dedupActor.get(key) ?? { n: 0, sum: 0, rated: 0 };
      cur.n++;
      if (r.rating != null) { cur.sum += r.rating; cur.rated++; }
      dedupActor.set(key, cur);
    }
  }
  const actorNames = [...dedupActor.keys()];
  const topActors = collect(dedupActor, { minN: 4, limit: 24, withSlug: true, profileFor: profilesFor(actorNames) });

  // ----- Cinematographers (NRK foto + TMDB DOP) -----
  const dopMap = tallyByName((r) => {
    const out = [];
    if (r.factbox?.foto) for (const n of String(r.factbox.foto).split(/\s+og\s+|,\s*/i)) out.push(n);
    const e = enrichment?.[r.id];
    if (e && !e.miss && e.crew?.dop) out.push(e.crew.dop);
    return out;
  });
  const topCinematographers = collect(dopMap, { minN: 3, limit: 18, withSlug: true });

  // ----- Composers (NRK musikk + TMDB composer) -----
  const composerMap = tallyByName((r) => {
    const out = [];
    if (r.factbox?.musikk) for (const n of String(r.factbox.musikk).split(/\s+og\s+|,\s*/i)) out.push(n);
    const e = enrichment?.[r.id];
    if (e && !e.miss && e.crew?.composer) out.push(e.crew.composer);
    return out;
  });
  const topComposers = collect(composerMap, { minN: 3, limit: 18, withSlug: true });

  // ----- Editors (NRK klipp + TMDB editor) -----
  const editorMap = tallyByName((r) => {
    const out = [];
    if (r.factbox?.klipp) for (const n of String(r.factbox.klipp).split(/\s+og\s+|,\s*/i)) out.push(n);
    const e = enrichment?.[r.id];
    if (e && !e.miss && e.crew?.editor) out.push(e.crew.editor);
    return out;
  });
  const topEditors = collect(editorMap, { minN: 3, limit: 18, withSlug: true });

  // ----- Distributors -----
  const distMap = tallyByName((r) => r.factbox?.distributor ? [r.factbox.distributor] : []);
  const topDistributors = collect(distMap, { minN: 6, limit: 18 });

  // ----- Production countries (ISO codes, confidence-gated in trimReview) -----
  // Co-productions count once for every country involved. Norway's own
  // totals are its row in `countries`; `norway` adds the complement
  // ("the rest" = has a country, but not Norway) and a per-year split.
  const countries = collect(tallyByName((r) => r.countries ?? []), { minN: 3, limit: Infinity, withHist: true })
    .map(({ key, ...v }) => ({ code: key, ...v }));
  const sideOf = (r) => (r.countries?.length ? (r.countries.includes('NO') ? 'no' : 'other') : null);
  const otherMap = tallyByName((r) => (sideOf(r) === 'other' ? ['other'] : []));
  const nvMap = tallyByName((r) => (sideOf(r) && yearOf(r) ? [`${yearOf(r)}:${sideOf(r)}`] : []));
  const nvAt = (key) => summarize(nvMap.get(key));
  const norway = {
    other: summarize(otherMap.get('other')),
    perYear: [...new Set([...nvMap.keys()].map((k) => Number(k.split(':')[0])))].sort((a, b) => a - b)
      .map((year) => ({ year, no: nvAt(`${year}:no`), other: nvAt(`${year}:other`) })),
  };

  // ----- Spoken languages (TMDB) -----
  const langMap = new Map();
  for (const r of reviews) {
    const e = enrichment?.[r.id];
    if (!e || e.miss) continue;
    for (const l of e.spokenLanguages ?? []) {
      if (!l || l === 'No Language') continue;
      const cur = langMap.get(l) ?? { n: 0, sum: 0, rated: 0 };
      cur.n++;
      if (r.rating != null) { cur.sum += r.rating; cur.rated++; }
      langMap.set(l, cur);
    }
  }
  const topLanguages = collect(langMap, { minN: 4, limit: 18 });

  // ----- "Birgers strengeste regissører" — directors with the lowest avg
  //         (min 3 reviews so it's not noise). Companion to topDirectors. -----
  const dirMap = new Map();
  for (const r of reviews) {
    const v = r.factbox?.regi ?? r.factbox?.serieskaper;
    if (!v) continue;
    for (const name of String(v).split(/\s+og\s+/)) {
      const k = name.trim();
      if (!k) continue;
      const cur = dirMap.get(k) ?? { n: 0, sum: 0, rated: 0 };
      cur.n++;
      if (r.rating != null) { cur.sum += r.rating; cur.rated++; }
      dirMap.set(k, cur);
    }
  }
  const lovedDirectors = collect(dirMap, { minN: 3, limit: 12, withSlug: true, sortBy: 'avg-desc', profileFor: profilesFor([...dirMap.keys()]) });
  const harshDirectors = collect(dirMap, { minN: 3, limit: 12, withSlug: true, sortBy: 'avg-asc', profileFor: profilesFor([...dirMap.keys()]) });

  // ----- Highest- and lowest-rated genres (with ≥10 reviews) -----
  const lovedGenres = collect(gMap, { minN: 10, limit: 8, sortBy: 'avg-desc' });
  const harshGenres = collect(gMap, { minN: 10, limit: 8, sortBy: 'avg-asc' });

  // ----- "Birgers favoritter per år" — single highest-rated review of each year -----
  const yearTopByYear = new Map();
  for (const r of reviews) {
    if (!r.rating) continue;
    const y = yearOf(r); if (!y) continue;
    const cur = yearTopByYear.get(y);
    if (!cur || (r.rating > cur.rating) || (r.rating === cur.rating && (r.publishedAt ?? '') > (cur.publishedAt ?? ''))) {
      yearTopByYear.set(y, r);
    }
  }
  const yearFavorites = [...yearTopByYear.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, r]) => ({
      year, id: r.id, slug: slugOf(r), name: r.name, rating: r.rating,
      regi: r.factbox?.regi ?? r.factbox?.serieskaper ?? null,
    }));

  // Year range
  const years = reviews.map(yearOf).filter(Boolean);

  return {
    builtAt: new Date().toISOString(),
    total,
    rated: rated.length,
    avg: Math.round(avg * 1000) / 1000,
    yearMin: Math.min(...years),
    yearMax: Math.max(...years),
    types,
    ratingHist,
    reviewsPerYear,
    decades,
    topDirectors,
    topGenres,
    scatter,
    heatmap,
    words,
    perfect6: ratingHist[5],
    worst1: ratingHist[0],
    notRated: total - rated.length,
    // New for v3
    topActors,
    topCinematographers,
    topComposers,
    topEditors,
    topDistributors,
    countries,
    norway,
    topLanguages,
    writtenIn: reviews
      .filter((r) => r.language)
      .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
      .map((r) => ({ id: r.id, slug: r.slug, name: r.name, rating: r.rating, language: r.language, year: yearOf(r) })),
    lovedDirectors,
    harshDirectors,
    lovedGenres,
    harshGenres,
    yearFavorites,
    // External rating cross-references
    scatterImdb,
    scatterRt,
    scatterMc,
    ratingBuckets,
    consensus,
    coverage: {
      imdb: scatterImdb.length,
      rt: scatterRt.length,
      mc: scatterMc.length,
    },
  };
}

// ---------- people index for global search ----------
function computePeopleIndex(reviews, enrichment) {
  // Tally every person who shows up anywhere (factbox or TMDB) and emit a
  // single row with their primary role + counts. This is what the search
  // palette searches against.
  const map = new Map();   // slug → { name, profile, asDirector, asCreator, asActor, asWriter, n, sum, rated }
  const profileExact = new Map();
  const profileFold = new Map();
  const fold = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').trim();

  for (const e of Object.values(enrichment)) {
    if (!e || e.miss) continue;
    if (e.crew?.director?.profile && e.crew.director.name) {
      if (!profileExact.has(e.crew.director.name)) profileExact.set(e.crew.director.name, e.crew.director.profile);
      const k = fold(e.crew.director.name);
      if (k && !profileFold.has(k)) profileFold.set(k, e.crew.director.profile);
    }
    for (const c of e.cast ?? []) {
      if (c.profile && c.name) {
        if (!profileExact.has(c.name)) profileExact.set(c.name, c.profile);
        const k = fold(c.name);
        if (k && !profileFold.has(k)) profileFold.set(k, c.profile);
      }
    }
  }
  const lookup = (name) => profileExact.get(name) ?? profileFold.get(fold(name)) ?? null;

  // One count per person per review per role, as lib/people.ts counts: NRK's
  // factbox and TMDB's cast often both list the same actor, and counting
  // both made one film look like two — listing people with no page.
  const seen = new Set();
  function bump(name, role, r) {
    if (!name || name.length < 2) return;
    const slug = personSlug(name);
    const key = `${slug}::${r.id}::${role}`;
    if (seen.has(key)) return;
    seen.add(key);
    let p = map.get(slug);
    if (!p) {
      p = { slug, name, profile: lookup(name),
        asDirector: 0, asCreator: 0, asWriter: 0, asActor: 0,
        asCinematographer: 0, asComposer: 0, asEditor: 0,
        n: 0, sum: 0, rated: 0 };
      map.set(slug, p);
    }
    if (role === 'director') p.asDirector++;
    else if (role === 'creator') p.asCreator++;
    else if (role === 'writer') p.asWriter++;
    else if (role === 'cinematographer') p.asCinematographer++;
    else if (role === 'composer') p.asComposer++;
    else if (role === 'editor') p.asEditor++;
    else p.asActor++;
    p.n++;
    if (r.rating != null) { p.sum += r.rating; p.rated++; }
  }
  function splitNames(s) {
    return (s ?? '').split(/\s+og\s+|,\s*/i).map((x) => x.trim()).filter((x) => x.length >= 2);
  }
  for (const r of reviews) {
    for (const n of splitNames(r.factbox?.regi)) bump(n, 'director', r);
    for (const n of splitNames(r.factbox?.serieskaper)) bump(n, 'creator', r);
    for (const n of splitNames(r.factbox?.manus)) bump(n, 'writer', r);
    for (const n of (r.factbox?.skuespillere ?? [])) bump((n ?? '').trim(), 'actor', r);
    const e = enrichment[r.id];
    if (e && !e.miss) {
      for (const c of e.cast ?? []) bump(c.name, 'actor', r);
      for (const n of splitNames(e.crew?.dop))      bump(n, 'cinematographer', r);
      for (const n of splitNames(e.crew?.composer)) bump(n, 'composer', r);
      for (const n of splitNames(e.crew?.editor))   bump(n, 'editor', r);
    }
  }

  const out = [];
  for (const p of map.values()) {
    // Only people with a page, or search results would lead to a 404.
    if (!hasPersonPage({ total: p.n, directed: p.asDirector + p.asCreator, hasProfile: !!p.profile })) continue;
    out.push({
      slug: p.slug,
      name: p.name,
      profile: p.profile,
      n: p.n,
      avg: p.rated ? Math.round((p.sum / p.rated) * 100) / 100 : null,
      // Same count-based pick as people/[slug].astro — picks the role
      // with the highest count, ties broken by the listed order (director
      // wins over actor when equal).
      role: ([
        ['director',        p.asDirector],
        ['creator',         p.asCreator],
        ['composer',        p.asComposer],
        ['cinematographer', p.asCinematographer],
        ['editor',          p.asEditor],
        ['writer',          p.asWriter],
        ['actor',           p.asActor],
      ].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0]?.[0]) || 'actor',
    });
  }
  out.sort((a, b) => b.n - a.n);
  return out;
}

// Review slug: <name-slug>-<idTail> — the trailing id keeps title-clashes apart.
function slugify(r) {
  const tail = (r.id ?? '').split('.').pop() ?? '';
  const base = nameSlug(r.name);
  return `${base}-${tail}`;
}

// Person slug: pure name slug, no id tail. Same logic as src/lib/slug.ts.
function personSlug(name) {
  return nameSlug(name);
}

function nameSlug(name) {
  const ascii = (name ?? '').toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  if (ascii) return ascii;
  let h = 0x811c9dc5;
  const s = String(name ?? '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `n-${(h >>> 0).toString(36).padStart(7, '0').slice(-7)}`;
}

function kb(n) { return `${(n / 1024).toFixed(1)} KB`; }

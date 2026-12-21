#!/usr/bin/env node
// Read all parsed per-article JSONs and produce the master dataset.
//
//   data/processed/reviews.json   — pretty array, suitable for committing
//   data/processed/reviews.ndjson — one record per line, easy to grep
//   data/processed/stats.json     — top-level counts, mostly for sanity
//
// Incremental by default: starts from the existing committed
// data/processed/reviews.json (1 BLOB ~2.7 MB) and merges in whatever
// per-article JSONs are present in data/raw/articles/ (newly fetched).
// This means a CI cold-start with an empty raw-articles cache produces
// a non-empty output by trusting what's already committed, instead of
// silently regressing to an empty digest.
//
// Filters: keep only records with @type === Review (parser already
// guarantees this) AND author.id === '18.264' (drops the few collab
// pieces). bodyText is dropped from the public dataset to keep it small;
// rawHtmlPath stays so the site can deep-link back to NRK.

import { readdir, readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWrite, atomicWriteJson, ensureDir, idFromUrl } from './util.mjs';
import { DUP_WINDOW_DAYS, days, normTitle } from './same-review.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ARTICLES_DIR = resolve(ROOT, 'data/raw/articles');
const OUT_DIR = resolve(ROOT, 'data/processed');
const REVIEWS_OUT = resolve(OUT_DIR, 'reviews.json');
// Hand-verified types for articles whose markup carries none (pre-2009) or
// the wrong one (2010–2014 films tagged MusicEvent). See the note in the
// file itself — entries are added only after reading the review.
const TYPE_OVERRIDES = resolve(ROOT, 'data/type-overrides.json');
const REPRINT_OVERRIDES = resolve(ROOT, 'data/reprint-overrides.json');
// Birger's 2000–2006 reviews, recovered from the Wayback Machine by
// scripts/legacy/. They predate the author API and most are gone from
// nrk.no entirely, so this committed file is their only source.
const LEGACY_REVIEWS = resolve(OUT_DIR, 'legacy-reviews.json');

const BIRGER_ID = '18.264';

// Mirrors reviewTypeFromItemType in parse-article.mjs, so an overridden
// type and the label rendered next to it can't drift apart.
const REVIEW_TYPE_LABEL = { Movie: 'Film', TVSeries: 'Serie', Game: 'Spill', VideoGame: 'Spill' };

function slim(r) {
  return {
    id: r.id,
    url: r.url,
    type: r.type,
    name: r.name,
    originalTitle: r.originalTitle ?? null,
    headline: r.headline,
    abstract: r.abstract,
    rating: r.rating,
    ratingMax: r.ratingMax,
    publishedAt: r.publishedAt,
    modifiedAt: r.modifiedAt,
    author: r.author,
    image: r.image,
    section: r.section,
    platform: r.platform,
    reviewType: r.reviewType,
    language: r.language ?? null,
    factbox: r.factbox,
    wordCount: r.wordCount,
  };
}

async function main() {
  await ensureDir(OUT_DIR);

  // Start from the committed digest. On CI cold-start this is the only
  // thing we have. On a local dev machine with a full raw/articles cache,
  // we'll completely overwrite each record below.
  const byId = new Map();
  let baselineCount = 0;
  try {
    const existing = JSON.parse(await readFile(REVIEWS_OUT, 'utf8'));
    for (const r of existing) {
      if (r?.id) byId.set(r.id, r);
    }
    baselineCount = byId.size;
  } catch { /* no prior digest; first build ever */ }

  // Republish notes already folded into originals. Every pass below can
  // replace a record wholesale, so they are put back afterwards — on a CI
  // cold start the digest is the only place they still exist.
  const carried = new Map();
  for (const r of byId.values()) if (r.republished) carried.set(r.id, r.republished);

  // Merge in fresh per-article JSONs. These exist for any article that the
  // current run actually fetched (or had cached locally as raw HTML).
  let merged = 0, droppedNotBirger = 0, droppedInvalid = 0;
  const republishes = [];
  let articleFiles = [];
  try { articleFiles = (await readdir(ARTICLES_DIR)).filter((f) => f.endsWith('.json') && !f.startsWith('_')); }
  catch { /* empty cache on CI cold start — that's fine */ }

  for (const f of articleFiles) {
    let r;
    try { r = JSON.parse(await readFile(resolve(ARTICLES_DIR, f), 'utf8')); }
    catch { droppedInvalid++; continue; }
    if (!r || !r.id) { droppedInvalid++; continue; }
    if (r.author?.id && r.author.id !== BIRGER_ID) { droppedNotBirger++; continue; }
    merged++;
    if (r.firstPublished) { byId.delete(r.id); republishes.push(r); continue; }
    byId.set(r.id, slim(r));
  }

  // Legacy records replace their previous selves wholesale and any that
  // build-legacy.mjs no longer emits (e.g. newly recognised as a duplicate
  // of a migrated review) are dropped, so the file stays authoritative.
  let legacy = 0;
  try {
    const records = JSON.parse(await readFile(LEGACY_REVIEWS, 'utf8'));
    for (const id of [...byId.keys()]) if (String(id).startsWith('wb.')) byId.delete(id);
    for (const r of records) { byId.set(r.id, r); legacy++; }
  } catch { /* no legacy import on this checkout */ }

  // This run's republishes are re-folded from their raw records, so their
  // carried entries go — a republish that no longer matches must not linger.
  const fresh = new Set(republishes.map((r) => r.id));
  for (const [id, entries] of carried) {
    const r = byId.get(id);
    if (!r) {
      if (fresh.has(id)) continue;   // a standalone republish, re-created below
      console.warn(`[build] warning: ${id} is gone, dropping its republish notes ${entries.map((e) => e.id)}`);
      continue;
    }
    const keep = entries.filter((e) => !fresh.has(e.id));
    if (keep.length) r.republished = keep;
    else delete r.republished;
  }
  const folded = republishes.filter((rp) => foldRepublish(rp, byId)).length;
  const reprints = await foldReprints(byId);

  // Apply the verified type overrides last, so they land on records from
  // either source (freshly parsed or carried over from the digest).
  let overridden = 0;
  try {
    const { types } = JSON.parse(await readFile(TYPE_OVERRIDES, 'utf8'));
    for (const [id, o] of Object.entries(types ?? {})) {
      const r = byId.get(id);
      if (!r || !o?.type || r.type === o.type) continue;
      r.type = o.type;
      // The markup's label described the wrong type too («Konsert» on films).
      r.reviewType = REVIEW_TYPE_LABEL[o.type] ?? r.reviewType ?? null;
      overridden++;
    }
  } catch { /* no override file — every type comes from the markup */ }

  // A Wayback-only review that NRK has republished is live again.
  for (const r of byId.values()) {
    if (r.republished && r.url?.startsWith('https://web.archive.org/')) r.url = r.republished[0].url;
  }

  const records = [...byId.values()]
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));

  await atomicWriteJson(REVIEWS_OUT, records);
  await atomicWrite(resolve(OUT_DIR, 'reviews.ndjson'), records.map((r) => JSON.stringify(r)).join('\n') + '\n');

  console.log(
    `[build] baseline ${baselineCount} + merged ${merged} + legacy ${legacy} ` +
    `(${folded} NRK republishes folded into their originals, ` +
    `${republishes.length - folded} with no original kept, ${reprints} verified reprints folded) ` +
    `(dropped ${droppedNotBirger} non-Birger, ${droppedInvalid} invalid, ` +
    `${overridden} types from verified overrides) ` +
    `→ ${records.length} reviews.`,
  );
  // Reassign so the legacy stats block below keeps working unchanged.
  // eslint-disable-next-line no-var
  var slim_records = records;

  // stats
  const byType = tally(slim_records, (r) => r.type);
  const byRating = tally(slim_records, (r) => r.rating);
  const byPlatform = tally(slim_records, (r) => r.platform);
  const byYear = tally(slim_records, (r) => r.publishedAt?.slice(0, 4));
  const stats = {
    builtAt: new Date().toISOString(),
    total: slim_records.length,
    droppedNonBirgerOrInvalid: droppedNotBirger + droppedInvalid,
    byType, byRating, byPlatform, byYearTop10: top(byYear, 10),
    yearRange: yearRange(slim_records),
  };
  await atomicWriteJson(resolve(OUT_DIR, 'stats.json'), stats);

  console.log(`[build] type:`, byType);
  console.log(`[build] rating:`, byRating);
  console.log(`[build] year range:`, stats.yearRange);
}

// ---- NRK republishes (PLAN.md § 4) ---------------------------------------
//
// A republish folds into its original as a `republished` entry; one with no
// original in the dex is kept, dated to when it first ran.

// The note gives a day, not a time; noon UTC is that same day in Oslo.
const firstRan = (rp) => `${rp.firstPublished.date}T12:00:00Z`;

// Returns whether the republish found its original.
function foldRepublish(rp, byId) {
  const entry = { id: rp.id, url: rp.url, name: rp.name, publishedAt: rp.publishedAt };
  const original = findOriginal(rp, byId);
  if (!original) {
    // modifiedAt is NRK's rerun, which the republished note already shows.
    byId.set(rp.id, { ...slim(rp), publishedAt: firstRan(rp), modifiedAt: null, republished: [entry] });
    return false;
  }
  if (original.rating != null && original.rating !== rp.rating) {
    throw new Error(
      `[build] republish ${rp.id} (${rp.name}, terningkast ${rp.rating}) matched ` +
      `${original.id} (${original.name}, terningkast ${original.rating}) — ratings differ. ` +
      `Check both by hand before folding.`,
    );
  }
  addRepublished(original, [entry]);
  return true;
}

// Reprints with no «først publisert» note, hand-verified in
// data/reprint-overrides.json, fold the same way. On a cold start the copy
// is already gone from the digest and its entry was carried; on a warm one
// it came back from its raw JSON and is folded again (addRepublished dedupes).
async function foldReprints(byId) {
  let reprints;
  try { ({ reprints } = JSON.parse(await readFile(REPRINT_OVERRIDES, 'utf8'))); }
  catch { return 0; }
  let n = 0;
  for (const [id, { original: originalId }] of Object.entries(reprints ?? {})) {
    const copy = byId.get(id);
    if (!copy) continue;
    const original = byId.get(originalId);
    if (!original) {
      console.warn(`[build] warning: reprint ${id} (${copy.name}) — original ${originalId} not in the dex, kept as is`);
      continue;
    }
    if (original.rating != null && copy.rating != null && original.rating !== copy.rating) {
      throw new Error(
        `[build] reprint ${id} (${copy.name}, terningkast ${copy.rating}) and its original ` +
        `${originalId} (terningkast ${original.rating}) disagree. Check both by hand.`,
      );
    }
    byId.delete(id);
    addRepublished(original, [{ id: copy.id, url: copy.url, name: copy.name, publishedAt: copy.publishedAt }]);
    n++;
  }
  return n;
}

// The same film, and either the record the note links to (still on nrk.no)
// or the closest within the window. Ties go to the lowest id, so a pair of
// same-day duplicates resolves the same way every run.
function findOriginal(rp, byId) {
  const linked = new Set(rp.firstPublished.urls.map(idFromUrl).filter(Boolean));
  const first = firstRan(rp);
  const rpNames = titles(rp);
  const films = [...byId.values()]
    .filter((r) => r.id !== rp.id && r.publishedAt && sameWork(titles(r), rpNames));
  return films.find((r) => linked.has(r.id) || linked.has(idFromUrl(r.url)))
    ?? films
      .filter((r) => days(r.publishedAt, first) <= DUP_WINDOW_DAYS)
      .sort((a, b) => days(a.publishedAt, first) - days(b.publishedAt, first) || a.id.localeCompare(b.id))[0]
    ?? null;
}

const titles = (r) => [r.name, r.originalTitle].map(normTitle).filter(Boolean);

// Wayback-era names can drop a series prefix («Fangen fra Azkaban» vs
// «Harry Potter og fangen fra Azkaban»), so one ending the other counts —
// from two words up, and never a prefix: «Harry Potter» is every film.
function sameWork(as, bs) {
  const ends = (long, short) => long === short || (short.includes(' ') && long.endsWith(` ${short}`));
  return as.some((x) => bs.some((y) => ends(x, y) || ends(y, x)));
}

// Keyed on the article number: NRK renames /artikkel/ slugs, and a renamed
// URL found again arrives under a second id. The first-seen entry stays,
// since its id is the one whose old page redirects.
const articleKey = (id) => /-(\d+)$/.exec(id)?.[1] ?? id;

function addRepublished(r, entries) {
  const list = [...(r.republished ?? [])];
  for (const e of entries) if (!list.some((x) => articleKey(x.id) === articleKey(e.id))) list.push(e);
  if (list.length) r.republished = list.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
}

function tally(items, keyFn) {
  const out = {};
  for (const it of items) {
    const k = keyFn(it) ?? '∅';
    out[k] = (out[k] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]));
}

function top(obj, n) {
  return Object.fromEntries(Object.entries(obj).slice(0, n));
}

function yearRange(items) {
  const ys = items.map((r) => r.publishedAt?.slice(0, 4)).filter(Boolean).sort();
  return { earliest: ys[0] ?? null, latest: ys.at(-1) ?? null };
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

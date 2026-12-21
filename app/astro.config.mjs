// @ts-check
import { defineConfig } from 'astro/config';
import vue from '@astrojs/vue';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { isIndexedPerson } from './src/lib/people-policy.mjs';

// Cache-busting tag for the JSON in public/data/. Those files keep fixed
// URLs across deploys, so a browser can keep an old copy while the new JS
// expects new fields (e.g. `countries`). Hashing their contents means the
// fetch URL changes exactly when the data does. Computed at config load,
// which runs after `prebuild`/`predev` (sync-data.mjs) has written them.
function dataVersion() {
  const dir = new URL('./public/data/', import.meta.url);
  const h = createHash('sha256');
  try {
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
      h.update(f).update(readFileSync(new URL(f, dir)));
    }
  } catch {
    h.update(String(Date.now()));   // no data yet — any fresh value will do
  }
  return h.digest('hex').slice(0, 10);
}

// Person pages that carry `noindex` (see people-policy.mjs). people.json
// lists every person with a page and is written by sync-data, which runs
// before the config loads (same as dataVersion above).
function unindexedPeople() {
  try {
    const people = JSON.parse(readFileSync(new URL('./public/data/people.json', import.meta.url), 'utf8'));
    return people.filter((p) => !isIndexedPerson(p.n)).map((p) => `/people/${p.slug}/`);
  } catch {
    return [];
  }
}

// <lastmod> per sitemap path, so search engines can tell new and changed
// pages from the thousands that haven't moved. Reviews use NRK's modified
// date (published date for Wayback-recovered ones, which have none); hubs
// use their newest review. People pages get none rather than a guess.
function lastmods() {
  /** @type {Map<string, string>} */
  const out = new Map();
  try {
    const slim = JSON.parse(readFileSync(new URL('./public/data/reviews.json', import.meta.url), 'utf8'));
    const full = JSON.parse(readFileSync(new URL('../data/processed/reviews.json', import.meta.url), 'utf8'));
    const modified = new Map(full.map((/** @type {any} */ r) => [r.id, r.modifiedAt]));
    /** @param {string} path @param {string} date */
    const bump = (path, date) => { if (!out.has(path) || out.get(path) < date) out.set(path, date); };
    for (const r of slim) {
      const date = modified.get(r.id) ?? r.publishedAt;
      if (!date) continue;
      out.set(`/reviews/${r.slug}/`, date);
      bump(`/timeline/${r.publishedAt.slice(0, 4)}/`, date);
      if (r.rating) bump(`/terningkast/${r.rating}/`, date);
      for (const hub of ['/', '/timeline/', '/stats/']) bump(hub, date);
    }
  } catch { /* no data yet — sitemap just goes without lastmod */ }
  return out;
}
const LASTMOD = lastmods();

// Old URLs of NRK republishes folded into the original review (written by
// sync-data, like the files above). Static output: a meta-refresh page with
// noindex and a canonical link, which Google treats as a permanent redirect.
function republishRedirects() {
  try {
    return JSON.parse(readFileSync(new URL('./src/_data/redirects.json', import.meta.url), 'utf8'));
  } catch {
    return {};
  }
}

// Resolve the canonical site URL. In CI we *must* know it — otherwise every
// link inside sitemap.xml, feed.xml and the OG meta tags resolves against the
// development placeholder. Local dev falls back to a placeholder; CI fails
// fast instead of silently shipping broken URLs.
const SITE = process.env.ASTRO_SITE;
if (!SITE && process.env.CI === 'true') {
  throw new Error(
    'ASTRO_SITE is not set on CI. Set it as a repo variable (Settings → ' +
    'Secrets and variables → Actions → Variables) to your final GH Pages URL ' +
    '(e.g. https://<user>.github.io/birgerpedia/ or your custom domain).',
  );
}

// Derive `base` from the site URL's pathname. Production is served from the
// custom domain root (ASTRO_SITE=https://birgerpedia.no/), so base = '/'. A
// GH Pages project URL (https://<user>.github.io/<repo>/) would give
// base = '/<repo>/'.
// Astro auto-prefixes its own emitted assets with this; for our own absolute
// paths in templates (href="/reviews/…"), use the `u()` helper in src/lib/url.ts.
let BASE = '/';
try {
  if (SITE) {
    const p = new URL(SITE).pathname;
    if (p && p !== '/') BASE = p.endsWith('/') ? p : `${p}/`;
  }
} catch { /* malformed ASTRO_SITE — fall back to '/' */ }

// A sitemap lists only pages meant for search: not the /random redirect
// stub, not noindexed person pages. Paths are relative to `base`.
const NOT_IN_SITEMAP = new Set(['/random/', ...unindexedPeople()]);

export default defineConfig({
  // Override at deploy time via `ASTRO_SITE` if you're on a custom domain.
  // GitHub Pages default URL is https://<user>.github.io/<repo>; set ASTRO_SITE
  // as a repo variable so the workflow's build step picks it up automatically.
  site: SITE ?? 'https://birgerpedia.local',
  base: BASE,
  // Pages are served as <path>/index.html and GH Pages 301s the slashless
  // form, so make dev behave the same: a link that misses the slash shows
  // up locally instead of as a redirect in production. `u()` adds it.
  trailingSlash: 'always',
  redirects: republishRedirects(),
  integrations: [
    vue({ jsx: false }),
    sitemap({
      filter: (page) => !NOT_IN_SITEMAP.has(new URL(page).pathname.slice(BASE.length - 1)),
      serialize(item) {
        const date = LASTMOD.get(new URL(item.url).pathname.slice(BASE.length - 1));
        return date ? { ...item, lastmod: date } : item;
      },
    }),
  ],

  vite: {
    plugins: [tailwindcss()],
    define: { __DATA_VERSION__: JSON.stringify(dataVersion()) },
  },

  // `hover` is the default. We previously set this to `viewport`, but pages
  // with many anchors (the /stats scatter has 1,693, /reviews has 1,914,
  // /timeline has thousands) caused the browser to fire off 1k+ concurrent
  // prefetch requests on load, which buries the dev server and stalls real
  // navigation. Opt selectively into viewport prefetch via
  // `data-astro-prefetch="viewport"` on individual links that benefit.
  prefetch: { defaultStrategy: 'hover', prefetchAll: false },

  // Render two pages at a time — GitHub's hosted runners have 2 vCPUs. With
  // ~11k pages this cut rendering ~15% locally; higher values gain little,
  // since page rendering is single-threaded JS and memory use grows.
  build: { inlineStylesheets: 'auto', concurrency: 2 },

  // Astro 7 changed the default to 'jsx', which strips whitespace using JSX
  // rules. That silently eats the significant space between adjacent inline
  // elements — our label/value pairs render as "LandUnited States of America",
  // "4,00snittkast", "Birger4/ 6". `true` keeps the HTML-aware compression
  // Astro used through v6: still minified, but whitespace that the browser
  // would render is preserved. Revisit only alongside a CSS pass that gives
  // those pairs explicit spacing.
  compressHTML: true,
});

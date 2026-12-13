// Absolute URLs and schema.org JSON-LD for the <head>.
//
// Crawlers and link unfurlers want absolute URLs everywhere — canonical,
// og:url, og:image, the Sitemap line in robots.txt — so everything here
// resolves against `site` from astro.config.mjs (ASTRO_SITE). Switching
// domains is then just a change of that variable.

import { u, withSlash } from './url';

const SITE = import.meta.env.SITE;

// Absolute URL for an internal path (base-prefixed via `u()`) or a
// pass-through for an already-absolute one.
export function abs(path: string): string {
  return new URL(u(path), SITE).href;
}

// Canonical form of a page URL. The build writes every page as
// <path>/index.html and GH Pages 301s the slashless form to the slashed
// one, and @astrojs/sitemap lists the slashed form, so canonicals match.
export function canonicalFor(pathname: string): string {
  return new URL(withSlash(pathname), SITE).href;
}

export const SITE_NAME = 'Birgerpedia';
export const DEFAULT_OG_IMAGE = '/og/home.png';

// sameAs ties these to the entities search engines already know, so every
// review's author and publisher resolve to the real Birger Vestmo and NRK.
export const BIRGER = {
  '@type': 'Person',
  name: 'Birger Vestmo',
  jobTitle: 'Filmanmelder',
  url: 'https://www.nrk.no/forfatter/birger-vestmo-18.264',
  sameAs: [
    'https://no.wikipedia.org/wiki/Birger_Vestmo',
    'https://www.wikidata.org/wiki/Q3657124',
  ],
} as const;

export const NRK = {
  '@type': 'Organization',
  name: 'NRK',
  url: 'https://www.nrk.no/',
  sameAs: ['https://www.wikidata.org/wiki/Q190238'],
} as const;

// BCP 47 tag for a review's language. The data uses ISO 639-3 `sme` for
// Northern Sami, whose shortest tag is `se`; unset means bokmål.
export function langTag(language: string | null | undefined): string {
  if (language === 'sme') return 'se';
  return language || 'nb';
}

// schema.org type for the reviewed work. Unknown types fall back to the
// generic CreativeWork rather than guessing.
export function workType(type: string): string {
  if (type === 'Movie') return 'Movie';
  if (type === 'TVSeries') return 'TVSeries';
  if (type === 'Game' || type === 'VideoGame') return 'VideoGame';
  return 'CreativeWork';
}

export function breadcrumbs(items: Array<{ name: string; path: string }>) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      item: abs(it.path),
    })),
  };
}

// Serialize for an inline <script type="application/ld+json">. Escaping
// `<` keeps a title like "</script>" from closing the tag early.
export function ldJson(data: object | object[]): string {
  const graph = Array.isArray(data) ? data : [data];
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })
    .replace(/</g, '\\u003c');
}

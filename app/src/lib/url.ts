// `import.meta.env.BASE_URL` is set automatically by Astro to match the
// `base` config (which we derive from ASTRO_SITE in astro.config.mjs). It
// always ends in '/'.
//
//   - Local dev:                  BASE_URL = '/'
//   - GH Pages /finnmich/birgerpedia/:  BASE_URL = '/birgerpedia/'
//   - Custom domain root deploy:  BASE_URL = '/'
//
// Always go through this helper when composing a link or fetch URL to an
// internal page or data file. External URLs (http://, https://, mailto:,
// data:) pass through unchanged so it's safe to call indiscriminately.
//
// Page paths get a trailing slash (`/reviews/x` → `/reviews/x/`). Every page
// is built as <path>/index.html, and GH Pages answers the slashless form with
// a 301, so a link without the slash costs crawlers and readers a redirect.
// Files (anything with an extension) are left alone.

const BASE = import.meta.env.BASE_URL;

// `/reviews/x` → `/reviews/x/`; `/feed.xml`, `/` and `` stay as they are.
export function withSlash(path: string): string {
  return path === '' || /\/$|\.[a-z0-9]+$/i.test(path) ? path : `${path}/`;
}

export function u(path: string): string {
  if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(path)) return path;   // already absolute/scheme
  const [, p, rest] = path.replace(/^\/+/, '').match(/^([^?#]*)(.*)$/)!;
  return BASE + withSlash(p) + rest;
}

// URL for a JSON file in public/data/, tagged with the build's data hash so
// a deploy that changes the data can never be read through a stale cached
// copy. Use this for every fetch of /data/*.json.
export function dataUrl(file: string): string {
  return `${u(`/data/${file}`)}?v=${__DATA_VERSION__}`;
}

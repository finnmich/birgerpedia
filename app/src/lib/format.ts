// Tiny presentation helpers. Norwegian conventions where applicable.

// The calendar day in Oslo, whatever the build machine's zone: CI runs in
// UTC, and NRK's new CMS stamps midnight publications as 23:00Z the day before.
const OSLO_DATE = new Intl.DateTimeFormat('nb-NO', {
  timeZone: 'Europe/Oslo', day: 'numeric', month: 'long', year: 'numeric',
});

export function formatNorwegianDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso.slice(0, 10);
  return OSLO_DATE.format(d);
}

export function formatYear(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 4);
}

export function formatRuntime(min: number | null | undefined): string {
  if (!min || min < 1) return '';
  const h = Math.floor(min / 60), m = min % 60;
  if (h && m) return `${h}t ${m}m`;
  if (h) return `${h}t`;
  return `${m}m`;
}

export function pad(n: number, width = 4): string {
  return String(n).padStart(width, '0');
}

// Written language of a review (Review.language, a primary subtag). Bokmål
// is the default and never labelled; these are the exceptions.
const LANGUAGE_NAMES: Record<string, string> = {
  nb: 'bokmål',
  nn: 'nynorsk',
  sme: 'nordsamisk',
  en: 'engelsk',
};

export function languageName(code: string | null | undefined): string {
  if (!code) return '';
  return LANGUAGE_NAMES[code] ?? code;
}

export function pluralize(n: number, one: string, many: string): string {
  return `${n.toLocaleString('nb-NO')} ${n === 1 ? one : many}`;
}

// Shorten to a search snippet's length at a word boundary.
export function clip(text: string, max = 155): string {
  return text.length <= max ? text : `${text.slice(0, text.lastIndexOf(' ', max - 1))} …`;
}

export function sanitizeQuotes(s: string | null | undefined): string {
  return (s ?? '').replace(/[«»“”]/g, '').trim();
}

// NRK's headline and abstract often just repeat the title: the headline
// "Forza Motorsport 6" or "Talladega Nights (DVD)", the abstract
// "ANMELDELSE: «Couture»" (most of the 2015–2025 ones). Those say nothing
// the title doesn't, so they count as missing.
const bare = (t: string) => t.toLowerCase().replace(/^anmeldelse\s*:?/, '').replace(/[^\p{L}\p{N}]/gu, '');

/** Birger's own words for a review, if NRK has any beyond the title. */
export function reviewText(r: { name: string; headline: string | null; abstract: string | null }) {
  const name = bare(r.name);
  // Still the title: plus a short tag ("… (DVD)") or the old site's rating
  // ("Dumpet av Sarah Marshall (5)"), or shortened before a colon
  // ("PotC: At Worlds End").
  const echoes = (t: string | null) => {
    if (!t) return true;
    const b = bare(t), tail = bare(t.split(':').at(-1)!);
    return (b.startsWith(name) && b.length - name.length <= 6)
      || (t.length < 60 && t.includes(':') && tail.length >= 4 && name.includes(tail));
  };
  const headline = echoes(r.headline) ? null : sanitizeQuotes(r.headline);
  const abstract = echoes(r.abstract) || (r.headline && bare(r.headline) === bare(r.abstract!)) ? null : r.abstract;
  return { headline, abstract };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
};

/** Decode the small set of HTML entities NRK's API leaks into title fields
 *  (e.g. `God&#039;s Own Country` → `God's Own Country`). Handles named
 *  refs and decimal/hex numeric refs. Idempotent — safe to call on
 *  already-decoded strings. */
export function decodeEntities(s: string | null | undefined): string {
  if (!s) return '';
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const cp = code[1] === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : m;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? m;
  });
}

export function ratingLabel(r: number | null | undefined): string {
  if (r == null) return 'Uten kast';
  return ['svakt','tynt','greit','solid','sterkt','mesterverk'][r - 1] ?? '';
}

export function platformBucket(s: string | null): 'cinema' | 'streaming' | 'distributor' | 'unknown' {
  if (!s) return 'unknown';
  const t = s.toLowerCase();
  if (/(kino|premiere|på kino)/.test(t)) return 'cinema';
  if (/(netflix|hbo|disney\+|prime|apple tv|viaplay|amazon|hulu|paramount\+|max)/.test(t)) return 'streaming';
  if (/ukjent|ikke|ennå|uvisst/.test(t)) return 'unknown';
  return 'distributor';
}

export function dieDots(n: number): { x: number; y: number }[] {
  // standard dice pip layout for n=1..6 on a unit-square (0..1)
  const layouts: Record<number, [number, number][]> = {
    1: [[.5,.5]],
    2: [[.25,.25],[.75,.75]],
    3: [[.25,.25],[.5,.5],[.75,.75]],
    4: [[.25,.25],[.75,.25],[.25,.75],[.75,.75]],
    5: [[.25,.25],[.75,.25],[.5,.5],[.25,.75],[.75,.75]],
    6: [[.25,.2],[.75,.2],[.25,.5],[.75,.5],[.25,.8],[.75,.8]],
  };
  return (layouts[n] ?? []).map(([x,y]) => ({ x, y }));
}

/** Norwegian decimal: 4.137 → "4,14". */
export function formatDecimal(x: number, digits = 2): string {
  return x.toFixed(digits).replace('.', ',');
}

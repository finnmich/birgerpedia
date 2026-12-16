<script setup lang="ts">
import { computed, onMounted, ref, h, defineComponent } from 'vue';
import Die from './Die.vue';
import { u, dataUrl } from '../../lib/url';
import { countryName, countryFlag } from '../../lib/countries.mjs';
import { languageName, formatDecimal } from '../../lib/format';
import { EVEN, MIN_YEAR_N, verdict } from '../../lib/consensus.mjs';
import type { ConsensusRow } from '../../lib/types';

// Tiny inline avatar helper to keep the template tidy (no separate file).
const PersonAvatar = defineComponent({
  props: {
    name: { type: String, required: true },
    profile: { type: String, default: null },
    size: { type: Number, default: 36 },
  },
  setup(props) {
    return () => {
      const dim = `${props.size}px`;
      const style = { width: dim, height: dim };
      if (props.profile) {
        return h('span', { class: 'pavatar', style }, [
          h('img', { src: props.profile, alt: props.name, loading: 'lazy' }),
        ]);
      }
      const mono = props.name.split(' ').map((s: string) => s[0]).slice(0, 2).join('');
      return h('span', { class: 'pavatar pavatar--mono', style }, [
        h('span', { class: 'mono' }, mono),
      ]);
    };
  },
});

function avgClass(avg: number | null) {
  if (avg == null) return '';
  if (avg >= 4.5) return 'gold';
  if (avg <= 3.5) return 'red';
  return '';
}

interface NamedRow {
  key: string;
  n: number;
  avg: number | null;
  slug?: string;
  profile?: string | null;
}
interface DirectorRow extends NamedRow { slug: string; profile?: string | null; }
interface YearFav {
  year: number; id: string; slug: string; name: string; rating: number; regi: string | null;
}

interface RatingSummary { n: number; avg: number | null; hist: number[]; }
interface CountryRow extends RatingSummary { code: string; }

interface Stats {
  builtAt: string;
  total: number;
  rated: number;
  avg: number;
  yearMin: number; yearMax: number;
  types: { Movie: number; TVSeries: number; Game: number };
  ratingHist: number[];
  reviewsPerYear: { year: number; n: number; rated: number; avg: number | null; byRating: number[] }[];
  decades: { decade: number; n: number; avg: number | null; sixes: number; ones: number }[];
  topDirectors: DirectorRow[];
  topGenres: NamedRow[];
  scatter: { id: string; slug: string; name: string; birger: number; tmdb: number; diff: number }[];
  heatmap: { years: number[]; byRating: number[][] };
  words: { token: string; count: number; avg: number }[];
  perfect6: number;
  worst1: number;
  notRated: number;
  // Round-3 expansions
  topActors: NamedRow[];
  topCinematographers: NamedRow[];
  topComposers: NamedRow[];
  topEditors: NamedRow[];
  topDistributors: NamedRow[];
  countries: CountryRow[];
  norway: {
    other: RatingSummary;
    perYear: { year: number; no: RatingSummary; other: RatingSummary }[];
  };
  topLanguages: NamedRow[];
  // Reviews NRK tags as written in something other than bokmål
  writtenIn: { id: string; slug: string; name: string; rating: number | null; language: string; year: number }[];
  lovedDirectors: DirectorRow[];
  harshDirectors: DirectorRow[];
  lovedGenres: NamedRow[];
  harshGenres: NamedRow[];
  yearFavorites: YearFav[];
  // External rating scatter datasets (Birger × IMDb / RT / Metacritic)
  scatterImdb: { id: string; slug: string; name: string; birger: number; imdb: number; votes: number | null; diff: number }[];
  scatterRt:   { id: string; slug: string; name: string; birger: number; rt: number; diff: number }[];
  scatterMc:   { id: string; slug: string; name: string; birger: number; mc: number }[];
  ratingBuckets: Record<string, { n: number; tmdb: number | null; imdb: number | null; rt: number | null; mc: number | null; tmdbN: number; imdbN: number; rtN: number; mcN: number }>;
  coverage: { imdb: number; rt: number; mc: number };
  consensus?: {
    overall: ConsensusRow | null;
    bySource: Record<'mc' | 'imdb' | 'tmdb', ConsensusRow | null>;
    perYear: (ConsensusRow & { year: number })[];
    rt: { n: number; birgerPositive: number; rtAvg: number } | null;
  };
}

const stats = ref<Stats | null>(null);
const error = ref<string | null>(null);

onMounted(async () => {
  try {
    const res = await fetch(dataUrl('stats.json'));
    stats.value = await res.json();
  } catch (e: any) { error.value = e.message; }
});

// ---------- chart helpers ----------
const W = 720, H = 220;
function pixelOf(year: number, points: { year: number }[]) {
  if (points.length < 2) return 0;
  const xMin = points[0].year, xMax = points.at(-1)!.year;
  return 30 + ((year - xMin) / Math.max(1, xMax - xMin)) * (W - 60);
}

const maxYearlyN = computed(() => Math.max(1, ...(stats.value?.reviewsPerYear.map((d) => d.n) ?? [1])));
// Fixed y-scales shared by each chart's line, dots and gridlines.
const volMax = computed(() => Math.max(160, Math.ceil(maxYearlyN.value / 20) * 20));
const volY = (n: number) => H - 20 - (n / volMax.value) * (H - 40);
const avgY = (v: number) => H - 20 - ((v - 2.5) / 3) * (H - 40);

const yearX = (year: number) => pixelOf(year, stats.value?.reviewsPerYear ?? []);
const linePath = (points: { x: number; y: number }[]) =>
  points.map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');

const avgYears = computed(() => (stats.value?.reviewsPerYear ?? []).filter((d) => d.avg != null));
const yearlyPath = computed(() =>
  linePath((stats.value?.reviewsPerYear ?? []).map((d) => ({ x: yearX(d.year), y: volY(d.n) }))));
const yearlyAvgPath = computed(() =>
  linePath(avgYears.value.map((d) => ({ x: yearX(d.year), y: avgY(d.avg!) }))));
const yearTicks = computed(() => {
  const a = stats.value?.reviewsPerYear ?? [];
  if (!a.length) return [];
  return a.filter((_, i) => i % 3 === 0 || i === a.length - 1);
});
const heatmapMax = computed(() => {
  if (!stats.value) return 1;
  let m = 1;
  for (const row of stats.value.heatmap.byRating) for (const v of row) if (v > m) m = v;
  return m;
});

// pip layout
function pipsFor(r: number): { x: number; y: number }[] {
  const layouts: Record<number, [number, number][]> = {
    1: [[.5,.5]], 2: [[.28,.28],[.72,.72]], 3: [[.26,.26],[.5,.5],[.74,.74]],
    4: [[.28,.28],[.72,.28],[.28,.72],[.72,.72]],
    5: [[.27,.27],[.73,.27],[.5,.5],[.27,.73],[.73,.73]],
    6: [[.27,.22],[.73,.22],[.27,.5],[.73,.5],[.27,.78],[.73,.78]],
  };
  return (layouts[r] ?? []).map(([x, y]) => ({ x, y }));
}

// Scatter
const SC_W = 720, SC_H = 380;
const SC_PADL = 36, SC_PADR = 16, SC_PADT = 16, SC_PADB = 30;
function scX(t: number) { return SC_PADL + (t / 10) * (SC_W - SC_PADL - SC_PADR); }
// Scatter dots more than this many pips off the diagonal get coloured.
const SC_OUTLIER = 0.75;
const scFill = (d: number) => d > SC_OUTLIER ? '#E8B946' : d < -SC_OUTLIER ? '#D43E2D' : '#F4EFE6';
function scY(b: number) { return SC_H - SC_PADB - ((b - 1) / 5) * (SC_H - SC_PADT - SC_PADB); }

const scatterSummary = computed(() => {
  if (!stats.value) return null;
  const xs = stats.value.scatter;
  if (!xs.length) return null;
  const generous = [...xs].sort((a, b) => b.diff - a.diff).slice(0, 5);
  const harsh    = [...xs].sort((a, b) => a.diff - b.diff).slice(0, 5);
  return { n: xs.length, generous, harsh };
});

// Word cloud sizing
const cloudMax = computed(() => Math.max(1, ...(stats.value?.words.map((w) => w.count) ?? [1])));
function wordSize(w: { count: number; avg: number }) {
  const t = Math.sqrt(w.count / cloudMax.value);
  return 0.78 + t * 1.6;
}
function wordColor(w: { count: number; avg: number }) {
  const t = Math.max(0, Math.min(1, (w.avg - 2) / 4));
  if (t < 0.5) {
    const k = t * 2;
    return `color-mix(in srgb, #D43E2D ${(1 - k) * 80}%, #B6AC9D ${k * 80}%)`;
  }
  const k = (t - 0.5) * 2;
  return `color-mix(in srgb, #B6AC9D ${(1 - k) * 80}%, #E8B946 ${k * 90 + 10}%)`;
}

// ---------- Countries ----------
// Diverging scale for the 1–6 distribution strip: red for the low dice,
// neutral khaki in the middle, gold for the high ones — the same poles the
// heatmap uses.
const DIE_COLORS = [
  '#D43E2D',
  'color-mix(in srgb, #D43E2D 55%, #4A4138)',
  '#5E554B',
  '#8F8577',
  'color-mix(in srgb, #E8B946 55%, #8F8577)',
  '#E8B946',
];
const COUNTRY_MIN_FOR_AVG = 10;   // avg sorts ignore countries thinner than this
const COUNTRY_PREVIEW = 15;
const countrySort = ref<'n' | 'high' | 'low'>('n');
const showAllCountries = ref(false);
const ratedOf = (s: RatingSummary) => s.hist.reduce((a, b) => a + b, 0);

// Display fields resolved once per load; stats.json ships codes only.
const countriesNamed = computed(() =>
  (stats.value?.countries ?? []).map((c) => ({ ...c, name: countryName(c.code), flag: countryFlag(c.code), rated: ratedOf(c) }))
);
// Norway's totals are its own row; "with a country" = Norway + the rest.
const norwayRow = computed(() => countriesNamed.value.find((c) => c.code === 'NO') ?? null);
const countryCoverage = computed(() => (norwayRow.value?.n ?? 0) + (stats.value?.norway.other.n ?? 0));

const countryRows = computed(() => {
  const rows = countriesNamed.value;
  if (countrySort.value === 'n') return rows;
  const dir = countrySort.value === 'high' ? -1 : 1;
  return rows
    .filter((c) => c.rated >= COUNTRY_MIN_FOR_AVG && c.avg != null)
    .sort((a, b) => dir * (a.avg! - b.avg!) || b.n - a.n);
});
const countryVisible = computed(() =>
  showAllCountries.value ? countryRows.value : countryRows.value.slice(0, COUNTRY_PREVIEW)
);
const countryMaxN = computed(() => Math.max(1, ...countriesNamed.value.map((c) => c.n)));

function histSegments(hist: number[]) {
  const total = hist.reduce((a, b) => a + b, 0) || 1;
  return hist.map((n, i) => ({ rating: i + 1, n, pct: (n / total) * 100, color: DIE_COLORS[i] }))
    .filter((s) => s.n > 0);
}
function fmtAvg(x: number | null) { return x == null ? '—' : formatDecimal(x); }
function pct(n: number, of: number) { return String(of ? Math.round((n / of) * 1000) / 10 : 0).replace('.', ','); }

// ---------- Birger vs. konsensus ----------
const CS_W = 720, CS_H = 220, CS_PADL = 38, CS_PADR = 12, CS_PADT = 16, CS_PADB = 22;
const CS_SOURCES = [
  { key: 'mc', label: 'Metacritic', sub: 'kritikere' },
  { key: 'imdb', label: 'IMDb', sub: 'publikum' },
  { key: 'tmdb', label: 'TMDB', sub: 'publikum' },
] as const;
const CS_COPY = {
  strict: { lede: 'Litt streng.', cmp: 'strengere', color: '#D43E2D' },
  mild: { lede: 'Litt mild.', cmp: 'mildere', color: '#E8B946' },
  even: { lede: 'Ingen av delene.', cmp: 'omtrent likt', color: '#7A6F62' },
} as const;
const showConsensusTable = ref(false);
const csOverall = computed(() => stats.value?.consensus?.overall ?? null);
const csVerdict = computed(() => verdict(csOverall.value?.diff ?? 0));
const csSourceTiles = computed(() => CS_SOURCES.flatMap((s) => {
  const row = stats.value?.consensus?.bySource[s.key];
  return row ? [{ ...s, ...row }] : [];
}));
const csYears = computed(() => stats.value?.consensus?.perYear ?? []);
const csYearsDesc = computed(() => csYears.value.toReversed());
// Label every fifth year, plus the last one unless it would crowd the previous label.
const csLabelYear = (year: number) =>
  year % 5 === 0 || (year === csYears.value.at(-1)?.year && year % 5 >= 2);
const csCount = (v: 'strict' | 'mild') => csYears.value.filter((y) => verdict(y.diff) === v).length;
// Symmetric around zero, at least ±0.2 so small gaps don't look dramatic.
const csMax = computed(() => Math.max(0.2, ...csYears.value.map((y) => Math.abs(y.diff))));
const csTicks = computed(() => {
  const m = Math.floor(csMax.value * 10) / 10;
  return [-m, -m / 2, m / 2, m];
});
const csY = (d: number) =>
  CS_PADT + ((csMax.value - d) / (2 * csMax.value)) * (CS_H - CS_PADT - CS_PADB);
// Bars sit at their year, so a year dropped for too few matches shows as a gap.
const csFirstYear = computed(() => csYears.value[0]?.year ?? 0);
const csSlot = computed(() =>
  (CS_W - CS_PADL - CS_PADR) / Math.max(1, (csYears.value.at(-1)?.year ?? 0) - csFirstYear.value + 1));
const csX = (year: number) => CS_PADL + (year - csFirstYear.value) * csSlot.value;
function fmtDiff(d: number) {
  const s = formatDecimal(Math.abs(d));
  return d > 0 ? `+${s}` : d < 0 ? `−${s}` : s;
}

// Norway vs the rest, yearly average. Years where either side has fewer
// than NV_MIN rated reviews are left out — a three-film year is noise.
const NV_W = 720, NV_H = 220, NV_PADL = 30, NV_PADR = 64, NV_PADT = 16, NV_PADB = 22;
const NV_MIN = 5;
const nvYears = computed(() =>
  (stats.value?.norway.perYear ?? []).filter((y) => ratedOf(y.no) >= NV_MIN && ratedOf(y.other) >= NV_MIN)
);
const nvDomain = computed(() => {
  const vals = nvYears.value.flatMap((y) => [y.no.avg!, y.other.avg!]);
  if (!vals.length) return { lo: 3, hi: 5 };
  return { lo: Math.min(3.5, Math.floor(Math.min(...vals) * 2) / 2), hi: Math.max(4.5, Math.ceil(Math.max(...vals) * 2) / 2) };
});
function nvX(year: number) {
  const ys = nvYears.value;
  if (ys.length < 2) return NV_PADL;
  const a = ys[0].year, b = ys.at(-1)!.year;
  return NV_PADL + ((year - a) / Math.max(1, b - a)) * (NV_W - NV_PADL - NV_PADR);
}
function nvY(v: number) {
  const { lo, hi } = nvDomain.value;
  return NV_H - NV_PADB - ((v - lo) / (hi - lo)) * (NV_H - NV_PADT - NV_PADB);
}
const nvTicks = computed(() => {
  const { lo, hi } = nvDomain.value;
  const out: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += 0.5) out.push(Math.round(v * 10) / 10);
  return out;
});
function nvPath(side: 'no' | 'other') {
  return nvYears.value
    .map((y, i) => `${i ? 'L' : 'M'} ${nvX(y.year).toFixed(1)} ${nvY(y[side].avg!).toFixed(1)}`)
    .join(' ');
}

const wordsByRating = computed(() => {
  if (!stats.value) return { high: [], low: [] };
  const arr = stats.value.words;
  return {
    high: [...arr].filter((w) => w.avg >= 4.4).sort((a, b) => b.avg - a.avg).slice(0, 10),
    low:  [...arr].filter((w) => w.avg <= 3.6).sort((a, b) => a.avg - b.avg).slice(0, 10),
  };
});
</script>

<template>
  <div v-if="error" class="empty-state t-meta">Klarte ikke å laste statistikken: {{ error }}</div>
  <div v-else-if="!stats" class="empty-state t-meta">laster statistikken…</div>

  <div v-else class="grid">
    <!-- ============== Headlines ============== -->
    <section class="hero-stats">
      <div class="big">
        <span class="num">{{ stats.total.toLocaleString('nb-NO') }}</span>
        <span class="lab">anmeldelser</span>
      </div>
      <div class="big">
        <span class="num">{{ stats.avg.toFixed(2).replace('.', ',') }}</span>
        <span class="lab">snittkast (av 6)</span>
      </div>
      <div class="big">
        <span class="num">{{ stats.types.Movie }}<span class="sub"> film</span></span>
        <span class="num">{{ stats.types.TVSeries }}<span class="sub"> serier</span></span>
        <span class="num">{{ stats.types.Game }}<span class="sub"> spill</span></span>
      </div>
    </section>

    <!-- ============== Birger vs. konsensus ============== -->
    <section v-if="stats.consensus && csOverall" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Birger mot konsensus</div>
        <h2 class="card-title">Er Birger mild eller streng?</h2>
        <p class="card-lede italic">
          {{ CS_COPY[csVerdict].lede }}
          På de {{ csOverall.n.toLocaleString('nb-NO') }} verkene som også har karakter hos
          Metacritic, IMDb eller TMDB ga Birger i snitt {{ fmtAvg(csOverall.birger) }},
          mens konsensus tilsvarer {{ fmtAvg(csOverall.consensus) }} på terningen.
          <template v-if="csYears.length">
            Han var strengere enn konsensus i {{ csCount('strict') }} av {{ csYears.length }} år,
            og mildere i {{ csCount('mild') }}.
          </template>
        </p>
      </header>

      <div class="cs-tiles">
        <div class="nv-tile cs-main">
          <span class="nv-label h-eyebrow">Alle tre samlet</span>
          <span class="nv-num">
            {{ fmtDiff(csOverall.diff) }}
          </span>
          <span class="nv-sub t-mono">terningøyne, {{ CS_COPY[csVerdict].cmp }}</span>
        </div>
        <div v-for="t in csSourceTiles" :key="t.key" class="nv-tile">
          <span class="nv-label h-eyebrow">{{ t.label }}</span>
          <span class="nv-num cs-small">{{ fmtDiff(t.diff) }}</span>
          <span class="nv-sub t-mono">Birger {{ fmtAvg(t.birger) }} mot {{ fmtAvg(t.consensus) }}</span>
          <span class="nv-sub t-mono">{{ t.sub }} · {{ t.n.toLocaleString('nb-NO') }} verk</span>
        </div>
        <div v-if="stats.consensus.rt" class="nv-tile">
          <span class="nv-label h-eyebrow">Rotten Tomatoes</span>
          <span class="nv-num cs-small">{{ stats.consensus.rt.birgerPositive }}<span class="nv-unit"> %</span></span>
          <span class="nv-sub t-mono">av Birgers kast er 4+, mot {{ stats.consensus.rt.rtAvg }} % positive hos kritikerne</span>
          <span class="nv-sub t-mono">{{ stats.consensus.rt.n.toLocaleString('nb-NO') }} verk</span>
        </div>
      </div>

      <figure v-if="csYears.length >= 3" class="nv-chart">
        <figcaption class="nv-legend t-mono">
          <span><i class="sw" :style="{ background: CS_COPY.strict.color }"></i>Strengere enn konsensus</span>
          <span><i class="sw" :style="{ background: CS_COPY.mild.color }"></i>Mildere</span>
          <span><i class="sw" :style="{ background: CS_COPY.even.color }"></i>Omtrent likt</span>
          <span class="muted">differanse i terningøyne per år</span>
        </figcaption>
        <svg :viewBox="`0 0 ${CS_W} ${CS_H}`" class="chart cs-svg"
             role="img" aria-label="Differansen mellom Birgers snittkast og konsensus, per år">
          <g v-for="t in csTicks" :key="`cst${t}`">
            <line :x1="CS_PADL" :x2="CS_W - CS_PADR" :y1="csY(t)" :y2="csY(t)"
                  stroke="#3A3330" stroke-dasharray="2 4" />
            <text :x="CS_PADL - 6" :y="csY(t) + 3" text-anchor="end"
                  font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ fmtDiff(t) }}</text>
          </g>
          <g v-for="y in csYears" :key="`cs${y.year}`" class="cs-col">
            <rect :x="csX(y.year) + 2" :width="Math.max(2, csSlot - 4)"
                  :y="Math.min(csY(0), csY(y.diff))"
                  :height="Math.max(1, Math.abs(csY(y.diff) - csY(0)))"
                  rx="2" :fill="CS_COPY[verdict(y.diff)].color" class="cs-bar" />
            <rect :x="csX(y.year)" :y="CS_PADT" :width="csSlot" :height="CS_H - CS_PADT - CS_PADB"
                  fill="transparent" class="nv-hit">
              <title>{{ y.year }}: Birger {{ fmtAvg(y.birger) }}, konsensus {{ fmtAvg(y.consensus) }} ({{ fmtDiff(y.diff) }}, {{ y.n }} verk)</title>
            </rect>
            <text v-if="csLabelYear(y.year)" :x="csX(y.year) + csSlot / 2" :y="CS_H - 6"
                  text-anchor="middle" font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ y.year }}</text>
          </g>
          <line :x1="CS_PADL" :x2="CS_W - CS_PADR" :y1="csY(0)" :y2="csY(0)" stroke="#7A6F62" stroke-width="1" />
        </svg>
      </figure>

      <button v-if="csYears.length" type="button" class="more-btn" :aria-expanded="showConsensusTable"
              @click="showConsensusTable = !showConsensusTable">
        {{ showConsensusTable ? 'Skjul tabellen' : 'Vis år for år som tabell' }}
      </button>
      <table v-if="showConsensusTable" class="bucket-table t-mono cs-table">
        <thead>
          <tr><th>År</th><th class="b-n">Verk</th><th>Birger</th><th>Konsensus</th><th>Differanse</th></tr>
        </thead>
        <tbody>
          <tr v-for="y in csYearsDesc" :key="`cst-${y.year}`">
            <td>{{ y.year }}</td>
            <td class="b-n">{{ y.n }}</td>
            <td class="b-val">{{ fmtAvg(y.birger) }}</td>
            <td>{{ fmtAvg(y.consensus) }}</td>
            <td>{{ fmtDiff(y.diff) }}</td>
          </tr>
        </tbody>
      </table>

      <p class="caption italic">
        Kildene er regnet om til terningskala ved å legge endepunktene oppå hverandre
        (Metacritic 0–100 og IMDb/TMDB 1–10 blir 1–6). Konsensus for et verk er snittet av kildene
        det finnes tall for. Rotten Tomatoes måler andel positive anmeldelser, ikke et snitt, og
        sammenlignes derfor med andelen av Birgers kast som er 4 eller mer. Avvik under {{ formatDecimal(EVEN) }} regnes
        som likt. År med færre enn {{ MIN_YEAR_N }} treff er utelatt.
      </p>
    </section>

    <!-- ============== Reviews per year ============== -->
    <section class="card">
      <header class="card-head">
        <div class="h-eyebrow">Volum</div>
        <h2 class="card-title">Anmeldelser per år</h2>
      </header>
      <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="chart">
        <defs>
          <linearGradient id="g-vol" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#F4EFE6" stop-opacity="0.45" />
            <stop offset="1" stop-color="#F4EFE6" stop-opacity="0.04" />
          </linearGradient>
        </defs>
        <g v-for="y in [50, 100, 150]" :key="y">
          <line :x1="30" :x2="W - 30" :y1="volY(y)" :y2="volY(y)"
                stroke="#3A3330" stroke-dasharray="2 4" />
          <text :x="W - 25" :y="volY(y) - 2"
                font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ y }}</text>
        </g>
        <path :d="`${yearlyPath} L ${W - 30} ${H - 20} L ${30} ${H - 20} Z`" fill="url(#g-vol)" />
        <path :d="yearlyPath" stroke="#F4EFE6" stroke-width="1.6" fill="none" />
        <g v-for="d in stats.reviewsPerYear" :key="d.year">
          <circle :cx="pixelOf(d.year, stats.reviewsPerYear)"
                  :cy="volY(d.n)" r="3" fill="#D43E2D" />
        </g>
        <g v-for="t in yearTicks" :key="`t${t.year}`">
          <text :x="pixelOf(t.year, stats.reviewsPerYear)" :y="H - 4"
                font-family="JetBrains Mono" font-size="9"
                text-anchor="middle" fill="#7A6F62">{{ t.year }}</text>
        </g>
      </svg>
      <p class="caption italic">
        Toppåret var {{ stats.reviewsPerYear.reduce((m, d) => d.n > m.n ? d : m, { n: 0, year: 0 }).year }}
        med {{ stats.reviewsPerYear.reduce((m, d) => d.n > m.n ? d : m, { n: 0, year: 0 }).n }} anmeldelser.
      </p>
    </section>

    <!-- ============== Average rating per year ============== -->
    <section class="card">
      <header class="card-head">
        <div class="h-eyebrow">Snitt</div>
        <h2 class="card-title">Snittkast over tid</h2>
      </header>
      <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="chart">
        <g v-for="y in [3, 4, 5]" :key="y">
          <line :x1="30" :x2="W - 30"
                :y1="avgY(y)" :y2="avgY(y)"
                stroke="#3A3330" stroke-dasharray="2 4" />
          <text :x="W - 25" :y="avgY(y) - 2"
                font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ y }}</text>
        </g>
        <path :d="yearlyAvgPath" stroke="#E8B946" stroke-width="2" fill="none" />
        <g v-for="d in avgYears" :key="`avg${d.year}`">
          <circle :cx="pixelOf(d.year, stats.reviewsPerYear)"
                  :cy="avgY(d.avg!)"
                  r="3" fill="#E8B946" />
        </g>
        <g v-for="t in yearTicks" :key="`av-t${t.year}`">
          <text :x="pixelOf(t.year, stats.reviewsPerYear)" :y="H - 4"
                font-family="JetBrains Mono" font-size="9"
                text-anchor="middle" fill="#7A6F62">{{ t.year }}</text>
        </g>
      </svg>
      <p class="caption italic">
        Snittet har ligget rundt fire hele veien.
      </p>
    </section>

    <!-- ============== Heatmap ============== -->
    <section class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Detalj</div>
        <h2 class="card-title">Kast per år — varmematrise</h2>
      </header>
      <div class="heatmap" :style="{ '--cols': stats.heatmap.years.length }">
        <div class="hm-row hm-axis">
          <div class="hm-corner"></div>
          <div v-for="y in stats.heatmap.years" :key="`hy${y}`" class="hm-year t-mono">
            <span v-if="(y % 5 === 0)">{{ y }}</span>
          </div>
        </div>
        <div v-for="rt in [6,5,4,3,2,1]" :key="`hr${rt}`" class="hm-row">
          <div class="hm-rt">
            <svg viewBox="0 0 100 100" width="22" height="22">
              <rect x="6" y="6" width="88" height="88" rx="14" fill="#F4EFE6" stroke="#C9BFAB" stroke-width="1.2"/>
              <circle v-for="(p, j) in pipsFor(rt)" :key="j"
                :cx="p.x * 100" :cy="p.y * 100"
                :r="rt === 1 ? 9 : 7.5" fill="#1A1614" />
            </svg>
          </div>
          <a v-for="(yi, i) in stats.heatmap.years" :key="`c${yi}-${rt}`"
             :href="u(`/reviews?r=${rt}&y0=${yi}&y1=${yi}`)"
             class="hm-cell"
             :style="{
               background: `color-mix(in srgb, ${rt >= 5 ? '#E8B946' : rt <= 2 ? '#D43E2D' : '#F4EFE6'}
                            ${Math.round((stats.heatmap.byRating[i][rt - 1] / heatmapMax) * 100)}%, transparent)`
             }"
             :title="`${yi} terningkast ${rt}: ${stats.heatmap.byRating[i][rt - 1]}`"
          />
        </div>
      </div>
    </section>

    <!-- ============== Top directors ============== -->
    <section class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Skapere</div>
        <h2 class="card-title">Mest anmeldte regissører</h2>
        <p class="card-lede italic">Min. 3 anmeldelser. Gult tall = snitt-terningkast.</p>
      </header>
      <ol class="top-list">
        <li v-for="(d, i) in stats.topDirectors" :key="d.name">
          <span class="t-mono rank">{{ String(i + 1).padStart(2, '0') }}</span>
          <a class="name" :href="u(`/people/${d.slug}`)">{{ d.name }}</a>
          <span class="bar-wrap">
            <span class="bar" :style="{ width: `${(d.n / stats.topDirectors[0].n) * 100}%` }"></span>
          </span>
          <span class="t-mono n">{{ d.n }}</span>
          <span v-if="d.avg != null" class="t-mono avg">{{ d.avg.toFixed(2).replace('.', ',') }}</span>
        </li>
      </ol>
    </section>

    <!-- ============== Histogram by rating ============== -->
    <section class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Terningen</div>
        <h2 class="card-title">Hele kastfordelingen</h2>
      </header>
      <ol class="rating-bars">
        <li v-for="(n, i) in stats.ratingHist" :key="i" class="rb">
          <Die :value="i + 1" :size="32" />
          <span class="rb-bar-wrap">
            <a class="rb-bar"
               :href="u(`/terningkast/${i + 1}`)"
               :style="{
                 width: `${(n / Math.max(...stats.ratingHist)) * 100}%`,
                 background: i + 1 === 6 ? '#E8B946' : i + 1 === 1 ? '#D43E2D' : '#F4EFE6'
               }">
              <span class="rb-n t-mono">{{ n.toLocaleString('nb-NO') }}</span>
            </a>
          </span>
          <span class="rb-pct t-mono">{{ Math.round(n / stats.rated * 1000) / 10 }} %</span>
        </li>
      </ol>
    </section>

    <!-- ============== Birger vs TMDB ============== -->
    <section v-if="stats.scatter.length" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Verden mot Birger</div>
        <h2 class="card-title">Hva mener Birger som ingen andre mener?</h2>
        <p class="card-lede italic">
          {{ stats.scatter.length.toLocaleString('nb-NO') }} verker plottet mot TMDBs publikumssnitt.
          Diagonalen er der de er enige. Over: Birger er mildere. Under: strengere.
        </p>
      </header>
      <div class="scatter-wrap">
        <svg :viewBox="`0 0 ${SC_W} ${SC_H}`" preserveAspectRatio="none" class="scatter">
          <line :x1="scX(1)" :y1="scY(1)" :x2="scX(10)" :y2="scY(6)"
                stroke="#E8B946" stroke-width="1" stroke-dasharray="3 5" opacity=".7" />
          <g v-for="b in [1,2,3,4,5,6]" :key="`y${b}`">
            <line :x1="SC_PADL" :x2="SC_W - SC_PADR" :y1="scY(b)" :y2="scY(b)"
                  stroke="#3A3330" stroke-dasharray="2 4" opacity=".6" />
            <text :x="SC_PADL - 6" :y="scY(b) + 3" text-anchor="end"
                  font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ b }}</text>
          </g>
          <g v-for="t in [0,2,4,6,8,10]" :key="`x${t}`">
            <line :x1="scX(t)" :x2="scX(t)" :y1="SC_PADT" :y2="SC_H - SC_PADB"
                  stroke="#3A3330" stroke-dasharray="2 4" opacity=".5" />
            <text :x="scX(t)" :y="SC_H - 8" text-anchor="middle"
                  font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ t }}</text>
          </g>
          <!-- Ratings are whole numbers, so the half-rows are always free of dots. -->
          <text :x="scX(0.5)" :y="scY(5.5) + 3" font-family="JetBrains Mono" font-size="9"
                fill="#7A6F62" letter-spacing="2">BIRGER MILDERE</text>
          <text :x="scX(10)" :y="scY(1.5) + 3" text-anchor="end" font-family="JetBrains Mono" font-size="9"
                fill="#7A6F62" letter-spacing="2">BIRGER STRENGERE</text>

          <a v-for="p in stats.scatter" :key="p.id" :href="u(`/reviews/${p.slug}`)">
            <circle
              :cx="scX(p.tmdb)" :cy="scY(p.birger)"
              :r="3.5"
              :fill="scFill(p.diff)"
              :opacity="0.55"
              class="pt"
            >
              <title>{{ p.name }} — Birger {{ p.birger }}/6, TMDB {{ p.tmdb.toFixed(1).replace('.', ',') }}</title>
            </circle>
          </a>
        </svg>
      </div>

      <div class="scatter-grid" v-if="scatterSummary">
        <div>
          <div class="h-eyebrow">Birger var mildere enn verden</div>
          <ol class="diff-list">
            <li v-for="p in scatterSummary.generous" :key="p.id">
              <a :href="u(`/reviews/${p.slug}`)">
                <span class="dl-die"><Die :value="p.birger" :size="26" :rotate="0" /></span>
                <span class="dl-name">{{ p.name }}</span>
                <span class="t-mono dl-tmdb">vs TMDB {{ p.tmdb.toFixed(1).replace('.', ',') }}</span>
              </a>
            </li>
          </ol>
        </div>
        <div>
          <div class="h-eyebrow">Birger var strengere enn verden</div>
          <ol class="diff-list">
            <li v-for="p in scatterSummary.harsh" :key="p.id">
              <a :href="u(`/reviews/${p.slug}`)">
                <span class="dl-die"><Die :value="p.birger" :size="26" :rotate="0" /></span>
                <span class="dl-name">{{ p.name }}</span>
                <span class="t-mono dl-tmdb">vs TMDB {{ p.tmdb.toFixed(1).replace('.', ',') }}</span>
              </a>
            </li>
          </ol>
        </div>
      </div>
    </section>

    <!-- ============== Headline word analysis ============== -->
    <section v-if="stats.words.length" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Birger-isms</div>
        <h2 class="card-title">Hvilke ord lover toppkast?</h2>
        <p class="card-lede italic">
          Ord som dukker opp i ≥ 4 anmeldelser, fargelagt etter snittet i overskriftene de står i.
          Gult = nesten alltid godt. Rødt = sjelden bra. Størrelsen er hyppigheten.
        </p>
      </header>

      <div class="cloud">
        <span v-for="w in stats.words.slice(0, 80)" :key="w.token"
              class="cw"
              :style="{ fontSize: wordSize(w) + 'rem', color: wordColor(w) }"
              :title="`${w.token} — i ${w.count} overskrifter, snitt ${w.avg.toFixed(2).replace('.', ',')}/6`"
        >{{ w.token }}</span>
      </div>

      <div class="cloud-grid">
        <div>
          <div class="h-eyebrow">Lover godt</div>
          <ol class="cl-list">
            <li v-for="w in wordsByRating.high" :key="w.token">
              <span class="cl-word">{{ w.token }}</span>
              <span class="cl-bar" :style="{ '--w': `${(w.avg / 6) * 100}%`, '--c': '#E8B946' }"></span>
              <span class="t-mono cl-num">{{ w.avg.toFixed(2).replace('.', ',') }}</span>
              <span class="t-mono cl-n">{{ w.count }}</span>
            </li>
          </ol>
        </div>
        <div>
          <div class="h-eyebrow">Lover svakt</div>
          <ol class="cl-list">
            <li v-for="w in wordsByRating.low" :key="w.token">
              <span class="cl-word">{{ w.token }}</span>
              <span class="cl-bar" :style="{ '--w': `${(w.avg / 6) * 100}%`, '--c': '#D43E2D' }"></span>
              <span class="t-mono cl-num">{{ w.avg.toFixed(2).replace('.', ',') }}</span>
              <span class="t-mono cl-n">{{ w.count }}</span>
            </li>
          </ol>
        </div>
      </div>
    </section>

    <!-- ============== Decade ledger ============== -->
    <section class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Tiårsbok</div>
        <h2 class="card-title">Hvert tiår, oppsummert</h2>
      </header>
      <div class="decades">
        <article v-for="d in stats.decades" :key="d.decade" class="dec">
          <div class="dec-num">{{ d.decade }}<span class="apos">'</span><span class="apos-s">s</span></div>
          <div class="dec-stats">
            <div><span class="t-mono dn">{{ d.n.toLocaleString('nb-NO') }}</span><span class="dl">verker</span></div>
            <div><span class="t-mono dn">{{ d.avg ? d.avg.toFixed(2).replace('.', ',') : '—' }}</span><span class="dl">snitt</span></div>
            <div><span class="t-mono dn">{{ d.sixes }}</span><span class="dl">mesterverk</span></div>
            <div><span class="t-mono dn">{{ d.ones }}</span><span class="dl">ettere</span></div>
          </div>
          <a class="dec-link" :href="u(`/reviews?d=${d.decade}`)">Se alle →</a>
        </article>
      </div>
    </section>

    <!-- ============== Loved / Harsh directors ============== -->
    <section v-if="stats.lovedDirectors.length" class="card">
      <header class="card-head">
        <div class="h-eyebrow">Birgers ynglinger</div>
        <h2 class="card-title">Regissører han elsker</h2>
        <p class="card-lede italic">Min. 3 anmeldelser, sortert etter snitt-terningkast.</p>
      </header>
      <ol class="rank-list">
        <li v-for="(p, i) in stats.lovedDirectors.slice(0, 8)" :key="p.key">
          <span class="t-mono rank">{{ String(i + 1).padStart(2, '0') }}</span>
          <PersonAvatar :name="p.key" :profile="p.profile" />
          <a class="rank-name" :href="u(`/people/${p.slug}`)">{{ p.key }}</a>
          <span class="rank-bar"><span :style="{ width: `${((p.avg ?? 0) / 6) * 100}%`, background: 'linear-gradient(90deg, var(--color-paper), var(--color-spark))' }"></span></span>
          <span class="t-mono badge gold">{{ (p.avg ?? 0).toFixed(2).replace('.', ',') }}</span>
          <span class="t-mono n">{{ p.n }}</span>
        </li>
      </ol>
    </section>

    <section v-if="stats.harshDirectors.length" class="card">
      <header class="card-head">
        <div class="h-eyebrow">Birgers strengeste</div>
        <h2 class="card-title">… og hvem han er hardest mot</h2>
        <p class="card-lede italic">Min. 3 anmeldelser, lavest snitt først.</p>
      </header>
      <ol class="rank-list">
        <li v-for="(p, i) in stats.harshDirectors.slice(0, 8)" :key="p.key">
          <span class="t-mono rank">{{ String(i + 1).padStart(2, '0') }}</span>
          <PersonAvatar :name="p.key" :profile="p.profile" />
          <a class="rank-name" :href="u(`/people/${p.slug}`)">{{ p.key }}</a>
          <span class="rank-bar"><span :style="{ width: `${((p.avg ?? 0) / 6) * 100}%`, background: 'linear-gradient(90deg, var(--color-stamp), color-mix(in srgb, var(--color-stamp) 50%, var(--color-mute)))' }"></span></span>
          <span class="t-mono badge red">{{ (p.avg ?? 0).toFixed(2).replace('.', ',') }}</span>
          <span class="t-mono n">{{ p.n }}</span>
        </li>
      </ol>
    </section>

    <!-- ============== Top actors ============== -->
    <section v-if="stats.topActors.length" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">På lerretet</div>
        <h2 class="card-title">Skuespillerne som går igjen</h2>
        <p class="card-lede italic">Fra NRKs faktabokser og rollelistene hos TMDB. Min. 4 opptredener.</p>
      </header>
      <ul class="actor-grid">
        <li v-for="p in stats.topActors" :key="p.key">
          <a v-if="p.slug" :href="u(`/people/${p.slug}`)" class="actor-card">
            <PersonAvatar :name="p.key" :profile="p.profile" :size="56" />
            <span class="ac-text">
              <span class="ac-name">{{ p.key }}</span>
              <span class="t-meta">
                {{ p.n }}<span class="muted"> opptr.</span>
                <span v-if="p.avg != null" class="muted"> · </span>
                <span v-if="p.avg != null" class="ac-avg">{{ p.avg.toFixed(2).replace('.', ',') }}</span>
              </span>
            </span>
          </a>
          <div v-else class="actor-card">
            <PersonAvatar :name="p.key" :profile="p.profile" :size="56" />
            <span class="ac-text">
              <span class="ac-name">{{ p.key }}</span>
              <span class="t-meta">
                {{ p.n }}<span class="muted"> opptr.</span>
              </span>
            </span>
          </div>
        </li>
      </ul>
    </section>

    <!-- ============== Crew leaderboards ============== -->
    <section v-if="stats.topCinematographers.length || stats.topComposers.length || stats.topEditors.length" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Mannskap</div>
        <h2 class="card-title">Hvem står bak?</h2>
        <p class="card-lede italic">Foto, musikk og klipp, fra NRKs faktabokser og TMDB.</p>
      </header>

      <div class="crew-grid">
        <div v-if="stats.topCinematographers.length" class="crew-col">
          <h3 class="h-eyebrow">Foto</h3>
          <ol class="rank-list mini">
            <li v-for="p in stats.topCinematographers.slice(0, 8)" :key="p.key">
              <a :href="u(`/people/${p.slug}`)" v-if="p.slug" class="rank-name">{{ p.key }}</a>
              <span v-else class="rank-name">{{ p.key }}</span>
              <span class="rank-bar"><span :style="{ width: `${((p.avg ?? 0) / 6) * 100}%` }"></span></span>
              <span class="t-mono badge" :class="avgClass(p.avg)">{{ p.avg != null ? p.avg.toFixed(2).replace('.', ',') : '—' }}</span>
              <span class="t-mono n">{{ p.n }}</span>
            </li>
          </ol>
        </div>

        <div v-if="stats.topComposers.length" class="crew-col">
          <h3 class="h-eyebrow">Musikk</h3>
          <ol class="rank-list mini">
            <li v-for="p in stats.topComposers.slice(0, 8)" :key="p.key">
              <a :href="u(`/people/${p.slug}`)" v-if="p.slug" class="rank-name">{{ p.key }}</a>
              <span v-else class="rank-name">{{ p.key }}</span>
              <span class="rank-bar"><span :style="{ width: `${((p.avg ?? 0) / 6) * 100}%` }"></span></span>
              <span class="t-mono badge" :class="avgClass(p.avg)">{{ p.avg != null ? p.avg.toFixed(2).replace('.', ',') : '—' }}</span>
              <span class="t-mono n">{{ p.n }}</span>
            </li>
          </ol>
        </div>

        <div v-if="stats.topEditors.length" class="crew-col">
          <h3 class="h-eyebrow">Klipp</h3>
          <ol class="rank-list mini">
            <li v-for="p in stats.topEditors.slice(0, 8)" :key="p.key">
              <a :href="u(`/people/${p.slug}`)" v-if="p.slug" class="rank-name">{{ p.key }}</a>
              <span v-else class="rank-name">{{ p.key }}</span>
              <span class="rank-bar"><span :style="{ width: `${((p.avg ?? 0) / 6) * 100}%` }"></span></span>
              <span class="t-mono badge" :class="avgClass(p.avg)">{{ p.avg != null ? p.avg.toFixed(2).replace('.', ',') : '—' }}</span>
              <span class="t-mono n">{{ p.n }}</span>
            </li>
          </ol>
        </div>
      </div>
    </section>

    <!-- ============== Genre love/harsh ============== -->
    <section v-if="stats.lovedGenres.length || stats.harshGenres.length" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Sjangerprofil</div>
        <h2 class="card-title">Hva slags film liker Birger best?</h2>
        <p class="card-lede italic">Hver sjanger med min. 10 anmeldelser, rangert etter snittkast.</p>
      </header>
      <div class="genre-pair">
        <div>
          <h3 class="h-eyebrow gold">Lover godt</h3>
          <ol class="rank-list mini">
            <li v-for="g in stats.lovedGenres" :key="g.key">
              <a class="rank-name" :href="u(`/reviews?g=${encodeURIComponent(g.key)}`)">{{ g.key }}</a>
              <span class="rank-bar"><span :style="{ width: `${((g.avg ?? 0) / 6) * 100}%`, background: 'linear-gradient(90deg, var(--color-paper), var(--color-spark))' }"></span></span>
              <span class="t-mono badge gold">{{ (g.avg ?? 0).toFixed(2).replace('.', ',') }}</span>
              <span class="t-mono n">{{ g.n }}</span>
            </li>
          </ol>
        </div>
        <div>
          <h3 class="h-eyebrow red">Lover svakt</h3>
          <ol class="rank-list mini">
            <li v-for="g in stats.harshGenres" :key="g.key">
              <a class="rank-name" :href="u(`/reviews?g=${encodeURIComponent(g.key)}`)">{{ g.key }}</a>
              <span class="rank-bar"><span :style="{ width: `${((g.avg ?? 0) / 6) * 100}%`, background: 'linear-gradient(90deg, var(--color-stamp), color-mix(in srgb, var(--color-stamp) 50%, var(--color-mute)))' }"></span></span>
              <span class="t-mono badge red">{{ (g.avg ?? 0).toFixed(2).replace('.', ',') }}</span>
              <span class="t-mono n">{{ g.n }}</span>
            </li>
          </ol>
        </div>
      </div>
    </section>

    <!-- ============== Countries ============== -->
    <section v-if="stats.countries?.length" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Geografi</div>
        <h2 class="card-title">Hvor kommer filmene fra?</h2>
        <p class="card-lede italic">
          Produksjonsland fra TMDB for {{ countryCoverage.toLocaleString('nb-NO') }} av
          {{ stats.total.toLocaleString('nb-NO') }} anmeldelser. Samproduksjoner teller for hvert land,
          så andelene summerer ikke til 100 %. Min. 3 anmeldelser.
        </p>
      </header>

      <!-- Norway vs the rest -->
      <div v-if="norwayRow" class="nv-tiles">
        <div class="nv-tile">
          <span class="nv-label h-eyebrow gold">🇳🇴 Norsk</span>
          <span class="nv-num">{{ fmtAvg(norwayRow.avg) }}</span>
          <span class="nv-sub t-mono">
            snitt · {{ norwayRow.n }} anm. · {{ pct(norwayRow.n, countryCoverage) }} %
          </span>
        </div>
        <div class="nv-tile">
          <span class="nv-label h-eyebrow">Resten av verden</span>
          <span class="nv-num">{{ fmtAvg(stats.norway.other.avg) }}</span>
          <span class="nv-sub t-mono">
            snitt · {{ stats.norway.other.n.toLocaleString('nb-NO') }} anm.
          </span>
        </div>
        <div class="nv-tile">
          <span class="nv-label h-eyebrow">Seksere</span>
          <span class="nv-num">
            {{ pct(norwayRow.hist[5], norwayRow.rated) }}<span class="nv-unit"> %</span>
            <span class="nv-vs">mot {{ pct(stats.norway.other.hist[5], ratedOf(stats.norway.other)) }} %</span>
          </span>
          <span class="nv-sub t-mono">andel norske mot resten</span>
        </div>
      </div>

      <figure v-if="nvYears.length >= 3" class="nv-chart">
        <figcaption class="nv-legend t-mono">
          <span><i class="sw" style="background:#E8B946"></i>Norsk</span>
          <span><i class="sw" style="background:#B6AC9D"></i>Resten</span>
          <span class="muted">snittkast per år · år med min. {{ NV_MIN }} av hver</span>
        </figcaption>
        <svg :viewBox="`0 0 ${NV_W} ${NV_H}`" preserveAspectRatio="none" class="chart"
             role="img" aria-label="Snittkast per år for norske filmer mot resten av verden">
          <g v-for="t in nvTicks" :key="`nvt${t}`">
            <line :x1="NV_PADL" :x2="NV_W - NV_PADR" :y1="nvY(t)" :y2="nvY(t)"
                  stroke="#3A3330" stroke-dasharray="2 4" />
            <text :x="NV_PADL - 6" :y="nvY(t) + 3" text-anchor="end"
                  font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ String(t).replace('.', ',') }}</text>
          </g>
          <path :d="nvPath('other')" stroke="#B6AC9D" stroke-width="2" fill="none" />
          <path :d="nvPath('no')" stroke="#E8B946" stroke-width="2" fill="none" />
          <g v-for="y in nvYears" :key="`nv${y.year}`">
            <circle :cx="nvX(y.year)" :cy="nvY(y.other.avg!)" r="4" fill="#B6AC9D" stroke="#181312" stroke-width="2" />
            <circle :cx="nvX(y.year)" :cy="nvY(y.no.avg!)" r="4" fill="#E8B946" stroke="#181312" stroke-width="2" />
            <rect :x="nvX(y.year) - 10" :y="NV_PADT" width="20" :height="NV_H - NV_PADT - NV_PADB"
                  fill="transparent" class="nv-hit">
              <title>{{ y.year }} — norsk {{ fmtAvg(y.no.avg) }} ({{ y.no.n }}), resten {{ fmtAvg(y.other.avg) }} ({{ y.other.n }})</title>
            </rect>
            <text v-if="y.year % 5 === 0" :x="nvX(y.year)" :y="NV_H - 6" text-anchor="middle"
                  font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ y.year }}</text>
          </g>
          <template v-if="nvYears.length">
            <text :x="nvX(nvYears.at(-1)!.year) + 8" :y="nvY(nvYears.at(-1)!.no.avg!) + 3"
                  font-family="JetBrains Mono" font-size="9" fill="#F4EFE6">Norsk</text>
            <text :x="nvX(nvYears.at(-1)!.year) + 8" :y="nvY(nvYears.at(-1)!.other.avg!) + 3"
                  font-family="JetBrains Mono" font-size="9" fill="#B6AC9D">Resten</text>
          </template>
        </svg>
      </figure>

      <!-- Full country table -->
      <div class="country-controls">
        <div class="seg" role="group" aria-label="Sorter land">
          <button type="button" :aria-pressed="countrySort === 'n'" @click="countrySort = 'n'">Flest</button>
          <button type="button" :aria-pressed="countrySort === 'high'" @click="countrySort = 'high'">Høyest snitt</button>
          <button type="button" :aria-pressed="countrySort === 'low'" @click="countrySort = 'low'">Lavest snitt</button>
        </div>
        <div class="kast-legend t-mono" aria-hidden="true">
          <span v-for="(c, i) in DIE_COLORS" :key="`kl${i}`"><i class="sw" :style="{ background: c }"></i>{{ i + 1 }}</span>
        </div>
      </div>
      <p v-if="countrySort !== 'n'" class="caption italic">Bare land med minst {{ COUNTRY_MIN_FOR_AVG }} terningkast.</p>

      <ol class="country-list">
        <li v-for="(c, i) in countryVisible" :key="c.code">
          <span class="t-mono rank">{{ String(i + 1).padStart(2, '0') }}</span>
          <a class="rank-name" :href="u(`/reviews?c=${c.code}`)" :title="`Se alle anmeldelser fra ${c.name}`">
            <span class="c-flag" aria-hidden="true">{{ c.flag }}</span>{{ c.name }}
          </a>
          <span class="rank-bar" :title="`${c.n} anmeldelser`">
            <span :style="{ width: `${(c.n / countryMaxN) * 100}%` }"></span>
          </span>
          <span class="c-dist" role="img"
                :aria-label="`Fordeling: ${c.hist.map((n, j) => `${n} × ${j + 1}`).join(', ')}`">
            <span v-for="seg in histSegments(c.hist)" :key="seg.rating"
                  :style="{ width: `${seg.pct}%`, background: seg.color }"
                  :title="`${seg.n} × terningkast ${seg.rating} (${Math.round(seg.pct)} %)`"></span>
          </span>
          <span class="t-mono n">{{ c.n }}</span>
          <span class="t-mono badge" :class="avgClass(c.avg)">{{ fmtAvg(c.avg) }}</span>
        </li>
      </ol>
      <button v-if="countryRows.length > COUNTRY_PREVIEW" type="button" class="more-btn"
              @click="showAllCountries = !showAllCountries">
        {{ showAllCountries ? 'Vis færre' : `Vis alle ${countryRows.length} land` }}
      </button>
    </section>

    <!-- ============== Distributors / Languages ============== -->
    <section v-if="stats.topDistributors.length || stats.topLanguages.length" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Strømmer & kilder</div>
        <h2 class="card-title">Hvem slipper filmene — og på hvilket språk?</h2>
      </header>
      <div class="crew-grid">
        <div v-if="stats.topDistributors.length" class="crew-col">
          <h3 class="h-eyebrow">Distributører</h3>
          <ol class="rank-list mini">
            <li v-for="d in stats.topDistributors.slice(0, 8)" :key="d.key">
              <span class="rank-name">{{ d.key }}</span>
              <span class="rank-bar"><span :style="{ width: `${((d.avg ?? 0) / 6) * 100}%` }"></span></span>
              <span class="t-mono badge" :class="avgClass(d.avg)">{{ d.avg != null ? d.avg.toFixed(2).replace('.', ',') : '—' }}</span>
              <span class="t-mono n">{{ d.n }}</span>
            </li>
          </ol>
        </div>
        <div v-if="stats.topLanguages.length" class="crew-col">
          <h3 class="h-eyebrow">Språk</h3>
          <ol class="rank-list mini">
            <li v-for="l in stats.topLanguages.slice(0, 8)" :key="l.key">
              <span class="rank-name">{{ l.key }}</span>
              <span class="rank-bar"><span :style="{ width: `${((l.avg ?? 0) / 6) * 100}%` }"></span></span>
              <span class="t-mono badge" :class="avgClass(l.avg)">{{ l.avg != null ? l.avg.toFixed(2).replace('.', ',') : '—' }}</span>
              <span class="t-mono n">{{ l.n }}</span>
            </li>
          </ol>
        </div>
      </div>
    </section>

    <!-- ============== Written language (målform) ============== -->
    <section v-if="stats.writtenIn?.length" class="card">
      <header class="card-head">
        <div class="h-eyebrow">Målform</div>
        <h2 class="card-title">Når Birger ikke skriver bokmål</h2>
        <p class="card-lede italic">
          Nesten alt er på bokmål. Dette er unntakene, ifølge NRKs egen språkmerking
          (som mangler for anmeldelsene fra 2000–2006).
        </p>
      </header>
      <ol class="rank-list mini">
        <li v-for="r in stats.writtenIn" :key="r.id">
          <a class="rank-name" :href="u(`/reviews/${r.slug}`)">{{ r.name }}</a>
          <span class="t-mono" :lang="r.language">{{ languageName(r.language) }}</span>
          <span class="t-mono badge" :class="avgClass(r.rating)">{{ r.rating ?? '—' }}</span>
          <span class="t-mono n">{{ r.year }}</span>
        </li>
      </ol>
      <a class="dec-link" :href="u(`/reviews?l=${[...new Set(stats.writtenIn.map((r) => r.language))].join(',')}`)">Se dem i indeksen →</a>
    </section>

    <!-- ============== Birger vs the world — cross-source bucket comparison ============== -->
    <section v-if="stats.coverage.imdb || stats.coverage.rt || stats.coverage.mc" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">På tvers av karakterskalaer</div>
        <h2 class="card-title">Hva sier verden om hvert kast?</h2>
        <p class="card-lede italic">
          For hver terningkast Birger har gitt: hva er gjennomsnittet hos TMDB, IMDb, Rotten Tomatoes og Metacritic?
          <template v-if="stats.coverage.rt === 0 && stats.coverage.mc === 0">
            (RT og Metacritic kommer når OMDb-nøkkelen er på plass.)
          </template>
        </p>
      </header>

      <table class="bucket-table t-mono">
        <thead>
          <tr>
            <th class="b-die">Birger</th>
            <th class="b-n">n</th>
            <th>TMDB <span class="muted">/10</span></th>
            <th>IMDb <span class="muted">/10</span></th>
            <th>RT <span class="muted">%</span></th>
            <th>Metacritic <span class="muted">/100</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="rt in [6,5,4,3,2,1]" :key="rt">
            <td class="b-die">
              <Die :value="rt" :size="36" />
            </td>
            <td class="b-n">{{ stats.ratingBuckets[rt]?.n.toLocaleString('nb-NO') ?? '—' }}</td>
            <td>
              <span v-if="stats.ratingBuckets[rt]?.tmdb != null">
                <span class="b-val">{{ stats.ratingBuckets[rt].tmdb.toFixed(2).replace('.', ',') }}</span>
                <span class="muted t-mono"> ({{ stats.ratingBuckets[rt].tmdbN }})</span>
              </span>
              <span v-else class="muted">—</span>
            </td>
            <td>
              <span v-if="stats.ratingBuckets[rt]?.imdb != null">
                <span class="b-val">{{ stats.ratingBuckets[rt].imdb.toFixed(2).replace('.', ',') }}</span>
                <span class="muted t-mono"> ({{ stats.ratingBuckets[rt].imdbN }})</span>
              </span>
              <span v-else class="muted">—</span>
            </td>
            <td>
              <span v-if="stats.ratingBuckets[rt]?.rt != null">
                <span class="b-val">{{ stats.ratingBuckets[rt].rt }}</span>
                <span class="muted t-mono"> ({{ stats.ratingBuckets[rt].rtN }})</span>
              </span>
              <span v-else class="muted">—</span>
            </td>
            <td>
              <span v-if="stats.ratingBuckets[rt]?.mc != null">
                <span class="b-val">{{ stats.ratingBuckets[rt].mc }}</span>
                <span class="muted t-mono"> ({{ stats.ratingBuckets[rt].mcN }})</span>
              </span>
              <span v-else class="muted">—</span>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <!-- ============== Birger × IMDb scatter ============== -->
    <section v-if="stats.scatterImdb?.length" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">IMDb-snittet</div>
        <h2 class="card-title">Birger versus 250 000 IMDb-stemmer</h2>
        <p class="card-lede italic">
          {{ stats.scatterImdb.length.toLocaleString('nb-NO') }} verker krysset med IMDbs publikumssnitt.
          Diagonal = enighet. Gult = Birger er mildere, rødt = strengere.
        </p>
      </header>
      <div class="scatter-wrap">
        <svg :viewBox="`0 0 ${SC_W} ${SC_H}`" preserveAspectRatio="none" class="scatter">
          <line :x1="scX(1)" :y1="scY(1)" :x2="scX(10)" :y2="scY(6)"
                stroke="#E8B946" stroke-width="1" stroke-dasharray="3 5" opacity=".7" />
          <g v-for="b in [1,2,3,4,5,6]" :key="`yi${b}`">
            <line :x1="SC_PADL" :x2="SC_W - SC_PADR" :y1="scY(b)" :y2="scY(b)"
                  stroke="#3A3330" stroke-dasharray="2 4" opacity=".6" />
            <text :x="SC_PADL - 6" :y="scY(b) + 3" text-anchor="end"
                  font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ b }}</text>
          </g>
          <g v-for="t in [0,2,4,6,8,10]" :key="`xi${t}`">
            <line :x1="scX(t)" :x2="scX(t)" :y1="SC_PADT" :y2="SC_H - SC_PADB"
                  stroke="#3A3330" stroke-dasharray="2 4" opacity=".5" />
            <text :x="scX(t)" :y="SC_H - 8" text-anchor="middle"
                  font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ t }}</text>
          </g>
          <a v-for="p in stats.scatterImdb" :key="p.id" :href="u(`/reviews/${p.slug}`)">
            <circle
              :cx="scX(p.imdb)" :cy="scY(p.birger)"
              :r="3.5"
              :fill="scFill(p.diff)"
              :opacity="0.55"
              class="pt"
            >
              <title>{{ p.name }} — Birger {{ p.birger }}/6, IMDb {{ p.imdb.toFixed(1).replace('.', ',') }}</title>
            </circle>
          </a>
        </svg>
      </div>
    </section>

    <!-- ============== Birger × Rotten Tomatoes scatter (only when populated) ============== -->
    <section v-if="stats.scatterRt?.length" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Tomatometer</div>
        <h2 class="card-title">Birger versus Rotten Tomatoes</h2>
        <p class="card-lede italic">
          {{ stats.scatterRt.length.toLocaleString('nb-NO') }} verker krysset med RT-tomatometer (kritiker-konsensus).
        </p>
      </header>
      <div class="scatter-wrap">
        <svg :viewBox="`0 0 ${SC_W} ${SC_H}`" preserveAspectRatio="none" class="scatter">
          <line :x1="scX(0)" :y1="scY(1)" :x2="scX(10)" :y2="scY(6)"
                stroke="#E8B946" stroke-width="1" stroke-dasharray="3 5" opacity=".7" />
          <g v-for="b in [1,2,3,4,5,6]" :key="`yr${b}`">
            <line :x1="SC_PADL" :x2="SC_W - SC_PADR" :y1="scY(b)" :y2="scY(b)"
                  stroke="#3A3330" stroke-dasharray="2 4" opacity=".6" />
            <text :x="SC_PADL - 6" :y="scY(b) + 3" text-anchor="end"
                  font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ b }}</text>
          </g>
          <g v-for="t in [0,20,40,60,80,100]" :key="`xr${t}`">
            <line :x1="scX(t/10)" :x2="scX(t/10)" :y1="SC_PADT" :y2="SC_H - SC_PADB"
                  stroke="#3A3330" stroke-dasharray="2 4" opacity=".5" />
            <text :x="scX(t/10)" :y="SC_H - 8" text-anchor="middle"
                  font-family="JetBrains Mono" font-size="9" fill="#7A6F62">{{ t }}%</text>
          </g>
          <a v-for="p in stats.scatterRt" :key="p.id" :href="u(`/reviews/${p.slug}`)">
            <circle
              :cx="scX(p.rt/10)" :cy="scY(p.birger)"
              :r="3.5"
              :fill="p.diff > 15 ? '#E8B946' : p.diff < -15 ? '#D43E2D' : '#F4EFE6'"
              :opacity="0.55"
              class="pt"
            >
              <title>{{ p.name }} — Birger {{ p.birger }}/6, RT {{ p.rt }}%</title>
            </circle>
          </a>
        </svg>
      </div>
    </section>

    <!-- ============== Year favourites ============== -->
    <section v-if="stats.yearFavorites.length" class="card wide">
      <header class="card-head">
        <div class="h-eyebrow">Toppen av hvert år</div>
        <h2 class="card-title">Birgers favoritt — år for år</h2>
        <p class="card-lede italic">Den best likte filmen hvert år.</p>
      </header>
      <ol class="year-fav-grid">
        <li v-for="y in stats.yearFavorites" :key="y.year">
          <a :href="u(`/reviews/${y.slug}`)" class="yf-card">
            <span class="yf-year h-display">{{ y.year }}</span>
            <Die :value="y.rating" :size="32" :rotate="-3" />
            <span class="yf-text">
              <span class="yf-title">{{ y.name }}</span>
              <span v-if="y.regi" class="t-meta">{{ y.regi }}</span>
            </span>
          </a>
        </li>
      </ol>
    </section>

  </div>
</template>

<style scoped>
/* `.muted` is a colour modifier applied to inline spans throughout the
   dashboard ("opptr.", " · ", "/10", etc.). Keep it inline-only.
   The full-bleed empty-state placeholder gets its own class. */
.muted { color: var(--fg-mute); }
.empty-state { color: var(--fg-mute); padding: 4rem 0; text-align: center; display: block; }

.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: clamp(1rem, 2vw, 2rem);
  margin-block: 2rem 6rem;
}
.wide { grid-column: 1 / -1; }

.hero-stats {
  grid-column: 1 / -1;
  display: flex;
  align-items: end;
  gap: clamp(1rem, 4vw, 4rem);
  padding-block: 1.5rem;
  border-block: 1px solid var(--color-line-dark);
  flex-wrap: wrap;
}
.big { display: flex; align-items: baseline; gap: 0.4rem; }
.big .num {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 144, "SOFT" 30, "WONK" 1;
  font-weight: 800;
  font-size: clamp(2rem, 4vw, 3rem);
  letter-spacing: -0.03em;
  line-height: 1;
  color: var(--color-paper);
  font-variant-numeric: tabular-nums;
}
.big .num .sub {
  font-family: var(--font-body);
  font-style: italic;
  font-size: 0.6em;
  color: var(--fg-mute);
  font-weight: 400;
  letter-spacing: 0;
  margin-left: 0.2em;
}
.big .lab {
  font-family: var(--font-mono);
  font-size: 0.66rem;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--fg-mute);
}

.card {
  display: flex; flex-direction: column; gap: 0.8rem;
  padding: 1.4rem 1.5rem 1.6rem;
  border: 1px solid var(--color-line-dark);
  background: var(--color-leader-2);
}
.card-head { display: flex; flex-direction: column; gap: 0.4rem; }
.card-title {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 96, "SOFT" 40, "WONK" 1;
  font-weight: 700;
  font-size: 1.45rem;
  line-height: 1.05;
  letter-spacing: -0.02em;
  margin: 0;
  color: var(--color-paper);
}
.card-lede {
  font-family: var(--font-body);
  font-size: 0.88rem;
  color: var(--fg-mute);
  margin: 0;
}
.caption {
  font-family: var(--font-body);
  font-size: 0.85rem;
  color: var(--fg-mute);
  margin-top: 0.4rem;
}
.chart { width: 100%; height: 220px; display: block; }

/* Heatmap */
.heatmap {
  display: grid;
  grid-template-rows: auto repeat(6, 22px);
  gap: 2px;
}
.hm-row {
  display: grid;
  grid-template-columns: 30px repeat(var(--cols), 1fr);
  gap: 2px;
  align-items: stretch;
}
.hm-axis { height: 18px; }
.hm-corner { width: 30px; }
.hm-year {
  display: flex; align-items: end; justify-content: center;
  font-size: 0.62rem; letter-spacing: 0.04em;
  color: var(--fg-mute); height: 18px;
}
.hm-rt { display: grid; place-items: center; }
.hm-cell {
  height: 22px;
  border: 1px solid rgba(255,255,255,.04);
  transition: outline .1s ease, transform .1s ease;
  display: block;
}
.hm-cell:hover { outline: 1.5px solid var(--color-paper); transform: scale(1.1); z-index: 1; }

/* Top list */
.top-list { list-style: none; margin: 0; padding: 0; }
.top-list li {
  display: grid;
  grid-template-columns: 32px minmax(140px, 1fr) minmax(0, 2fr) auto auto;
  gap: 0.75rem;
  align-items: center;
  padding-block: 0.4rem;
  border-bottom: 1px dashed var(--color-line-dark);
}
.top-list li:last-child { border-bottom: 0; }
.top-list .rank { color: var(--color-stamp); font-size: 0.7rem; }
.top-list .name {
  text-decoration: none;
  color: var(--color-paper);
  border-bottom: 1px dotted transparent;
  font-family: var(--font-display);
  font-weight: 600;
  font-size: 1rem;
  font-variation-settings: "opsz" 96, "SOFT" 30, "WONK" 1;
}
.top-list .name:hover { color: var(--color-spark); border-bottom-color: var(--color-spark); }
.top-list .bar-wrap { height: 6px; background: var(--color-leader-3); position: relative; overflow: hidden; }
.top-list .bar {
  position: absolute; inset: 0 auto 0 0;
  background: linear-gradient(90deg, var(--color-paper), var(--color-spark));
}
.top-list .n { color: var(--fg-mute); font-size: 0.78rem; min-width: 24px; text-align: right; }
.top-list .avg {
  background: color-mix(in srgb, var(--color-spark) 15%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-spark) 50%, transparent);
  padding: 0.2rem 0.45rem;
  font-size: 0.72rem;
  color: var(--color-spark);
}

/* Rating bars */
.rating-bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.7rem; }
.rb { display: grid; grid-template-columns: 40px 1fr 60px; gap: 0.8rem; align-items: center; }
.rb-bar-wrap {
  background: var(--color-leader-3);
  height: 28px;
  position: relative;
  overflow: hidden;
}
.rb-bar {
  display: flex; align-items: center; justify-content: flex-end;
  padding-right: 0.7rem;
  height: 100%;
  background: var(--color-paper);
  color: var(--color-leader);
  text-decoration: none;
  transition: width 1s var(--ease-paper), filter .15s ease;
}
.rb-bar:hover { filter: brightness(1.08); }
.rb-n { font-size: 0.78rem; letter-spacing: 0.06em; font-weight: 600; }
.rb-pct { color: var(--fg-mute); font-size: 0.78rem; text-align: right; }

/* Scatter */
.scatter-wrap { position: relative; }
.scatter { width: 100%; height: 380px; display: block; }
.scatter .pt { cursor: pointer; transition: r .15s ease, opacity .15s ease; }
.scatter a:hover .pt { r: 6; opacity: 1; }

.scatter-grid {
  margin-top: 1.4rem;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2rem;
  border-top: 1px solid var(--color-line-dark);
  padding-top: 1.2rem;
}
.diff-list { list-style: none; margin: 0.6rem 0 0; padding: 0; display: flex; flex-direction: column; }
.diff-list li { border-bottom: 1px dashed var(--color-line-dark); }
.diff-list li:last-child { border-bottom: 0; }
.diff-list a {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 0.7rem;
  align-items: center;
  padding-block: 0.45rem;
  text-decoration: none;
  color: inherit;
  transition: color .2s ease;
}
.diff-list a:hover { color: var(--color-spark); }
.dl-die { display: grid; place-items: center; }
.dl-name {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 96, "SOFT" 30, "WONK" 1;
  font-weight: 600;
  font-size: 0.95rem;
  line-height: 1.1;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.dl-tmdb { color: var(--fg-mute); font-size: 0.7rem; }

/* Word cloud */
.cloud {
  display: flex; flex-wrap: wrap; gap: 0.4rem 0.7rem;
  align-items: baseline; justify-content: center;
  padding: 1.4rem 0.4rem;
  line-height: 1.1;
}
.cw {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 96, "SOFT" 60, "WONK" 1;
  font-weight: 600;
  font-style: italic;
  letter-spacing: -0.01em;
  cursor: default;
  transition: transform .25s ease;
}
.cw:hover { transform: translateY(-1px) scale(1.04); }

.cloud-grid {
  margin-top: 1.4rem;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2rem;
  border-top: 1px solid var(--color-line-dark);
  padding-top: 1.2rem;
}
.cl-list { list-style: none; margin: 0.6rem 0 0; padding: 0; }
.cl-list li {
  display: grid;
  grid-template-columns: minmax(110px, 1.2fr) minmax(0, 2fr) auto auto;
  gap: 0.7rem;
  align-items: center;
  padding-block: 0.4rem;
  border-bottom: 1px dashed var(--color-line-dark);
}
.cl-list li:last-child { border-bottom: 0; }
.cl-word {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 96, "SOFT" 30, "WONK" 1;
  font-style: italic;
  font-weight: 600;
  font-size: 1rem;
  letter-spacing: -0.01em;
}
.cl-bar {
  display: block;
  height: 5px;
  background: linear-gradient(to right, var(--c) calc(var(--w)), var(--color-leader-3) calc(var(--w)));
}
.cl-num {
  font-size: 0.72rem;
  background: color-mix(in srgb, var(--color-paper) 5%, transparent);
  border: 1px solid var(--color-line-dark);
  padding: 0.16rem 0.4rem;
  text-align: center;
  min-width: 38px;
}
.cl-n { color: var(--fg-mute); font-size: 0.7rem; min-width: 24px; text-align: right; }

/* Decades */
.decades {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 1rem;
}
.dec {
  display: flex; flex-direction: column; gap: 0.8rem;
  padding: 1rem 1.1rem;
  border: 1px solid var(--color-line-dark);
  background: var(--color-leader-3);
}
.dec-num {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 144, "SOFT" 30, "WONK" 1;
  font-weight: 800;
  font-size: 2.4rem;
  letter-spacing: -0.04em;
  line-height: 0.9;
  color: var(--color-paper);
}
.dec-num .apos { color: var(--color-stamp); font-style: italic; }
.dec-num .apos-s { font-size: 0.6em; font-style: italic; color: var(--fg-mute); }
.dec-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem 0.8rem; }
.dec-stats > div { display: flex; flex-direction: column; gap: 0.05rem; }
.dec-stats .dn { font-size: 1.05rem; color: var(--color-paper); font-variant-numeric: tabular-nums; }
.dec-stats .dl {
  font-family: var(--font-mono);
  font-size: 0.62rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--fg-mute);
}
.dec-link {
  font-family: var(--font-mono);
  font-size: 0.66rem;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--fg-mute);
  text-decoration: none;
  align-self: flex-start;
}
.dec-link:hover { color: var(--color-stamp); }

/* ----- Bucket comparison table ----- */
.bucket-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
}
.bucket-table th, .bucket-table td {
  text-align: left;
  padding: 0.6rem 0.7rem;
  border-bottom: 1px dashed var(--color-line-dark);
}
.bucket-table thead th {
  font-family: var(--font-mono);
  font-size: 0.62rem;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--fg-mute);
  border-bottom: 1px solid var(--color-line-dark);
}
.bucket-table .b-die { width: 56px; padding-block: 0.3rem; }
.bucket-table .b-n {
  width: 50px;
  color: var(--fg-mute);
  font-variant-numeric: tabular-nums;
}
.bucket-table .b-val {
  color: var(--color-paper);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.bucket-table .muted { color: var(--fg-mute); }
.bucket-table th .muted { font-weight: 400; letter-spacing: 0.04em; text-transform: none; font-size: 0.6rem; }
.bucket-table tbody tr:hover {
  background: color-mix(in srgb, var(--color-paper) 3%, transparent);
}

@media (max-width: 700px) {
  .bucket-table { font-size: 0.78rem; }
  .bucket-table th, .bucket-table td { padding: 0.4rem 0.4rem; }
  .bucket-table .b-die { width: 40px; }
}

/* ----- Person avatar ----- */
.pavatar {
  display: grid;
  place-items: center;
  border-radius: 999px;
  overflow: hidden;
  background: var(--color-leader-3);
  border: 1px solid var(--color-line-dark);
  flex-shrink: 0;
}
.pavatar img {
  width: 100%; height: 100%; object-fit: cover;
  filter: grayscale(.15) contrast(1.05);
  transition: filter .25s ease;
}
.pavatar:hover img { filter: grayscale(0) contrast(1.1); }
.pavatar--mono .mono {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 96, "SOFT" 30, "WONK" 1;
  font-weight: 700;
  font-size: 0.78rem;
  color: var(--fg-mute);
}

/* ----- Generic rank lists (loved/harsh, crew, distributors, etc.) ----- */
.rank-list { list-style: none; margin: 0.6rem 0 0; padding: 0; }
.rank-list li {
  display: grid;
  grid-template-columns: 28px auto minmax(120px, 1fr) minmax(60px, 1.4fr) auto auto;
  gap: 0.7rem;
  align-items: center;
  padding-block: 0.5rem;
  border-bottom: 1px dashed var(--color-line-dark);
}
.rank-list li:last-child { border-bottom: 0; }
.rank-list.mini li {
  grid-template-columns: minmax(100px, 1fr) minmax(60px, 1.5fr) auto auto;
  padding-block: 0.42rem;
}
.rank-list .rank, .country-list .rank { color: var(--color-stamp); font-size: 0.7rem; }
.rank-list .rank-name, .country-list .rank-name {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 96, "SOFT" 30, "WONK" 1;
  font-weight: 600;
  font-size: 0.95rem;
  letter-spacing: -0.012em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-decoration: none;
  color: var(--color-paper);
  border-bottom: 1px dotted transparent;
  transition: color .2s ease, border-color .2s ease;
}
a.rank-name:hover { color: var(--color-spark); border-bottom-color: var(--color-spark); }
.rank-list .rank-bar, .country-list .rank-bar {
  display: block;
  height: 5px;
  background: var(--color-leader-3);
  position: relative;
  overflow: hidden;
}
.rank-list .rank-bar > span, .country-list .rank-bar > span {
  position: absolute; inset: 0 auto 0 0;
  background: linear-gradient(90deg, var(--color-paper), var(--color-paper-3));
}
.rank-list .badge, .country-list .badge {
  font-size: 0.72rem;
  padding: 0.18rem 0.42rem;
  text-align: center;
  min-width: 40px;
  border: 1px solid var(--color-line-dark);
}
.rank-list .badge.gold, .country-list .badge.gold {
  background: color-mix(in srgb, var(--color-spark) 15%, transparent);
  border-color: color-mix(in srgb, var(--color-spark) 50%, transparent);
  color: var(--color-spark);
}
.rank-list .badge.red, .country-list .badge.red {
  background: color-mix(in srgb, var(--color-stamp) 12%, transparent);
  border-color: color-mix(in srgb, var(--color-stamp) 50%, transparent);
  color: var(--color-stamp);
}
.rank-list .n, .country-list .n { color: var(--fg-mute); font-size: 0.72rem; min-width: 24px; text-align: right; }

.h-eyebrow.gold { color: var(--color-spark); }

/* ----- Birger vs. konsensus ----- */
.cs-tiles {
  display: grid;
  grid-template-columns: 1.3fr repeat(4, minmax(0, 1fr));
  gap: 1rem;
  padding-block: 0.6rem 0.2rem;
  border-top: 1px solid var(--color-line-dark);
}
.cs-small { font-size: clamp(1.2rem, 2.4vw, 1.6rem); }
.cs-svg { height: auto; }
.cs-col:hover .cs-bar { filter: brightness(1.15); }
.cs-table { margin-top: 0.6rem; }
@media (max-width: 760px) {
  .cs-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cs-main { grid-column: 1 / -1; }
}

/* ----- Countries ----- */
.nv-tiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem;
  padding-block: 0.6rem 0.2rem;
  border-top: 1px solid var(--color-line-dark);
}
.nv-tile { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; }
.nv-num {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 144, "SOFT" 30, "WONK" 1;
  font-weight: 800;
  font-size: clamp(1.6rem, 3.4vw, 2.4rem);
  line-height: 1;
  letter-spacing: -0.03em;
  color: var(--color-paper);
  font-variant-numeric: tabular-nums;
}
.nv-unit { font-size: 0.55em; color: var(--fg-mute); font-weight: 400; }
.nv-vs {
  font-family: var(--font-body); font-style: italic; font-weight: 400;
  font-size: 0.42em; letter-spacing: 0; color: var(--fg-mute); margin-left: 0.3em;
}
.nv-sub { font-size: 0.68rem; color: var(--fg-mute); }
.nv-chart { margin: 0.4rem 0 0; }
.nv-legend, .kast-legend {
  display: flex; flex-wrap: wrap; gap: 0.4rem 1rem; align-items: center;
  font-size: 0.68rem; color: var(--color-paper-2);
}
.kast-legend { gap: 0.6rem; color: var(--fg-mute); }
.sw { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 0.35rem; vertical-align: -1px; }
.nv-hit { cursor: default; }
.nv-hit:hover { fill: color-mix(in srgb, #F4EFE6 6%, transparent); }

.country-controls {
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0.8rem;
  margin-top: 0.8rem; padding-top: 0.8rem; border-top: 1px solid var(--color-line-dark);
}
.seg { display: inline-flex; border: 1px solid var(--color-line-dark); }
.seg button {
  font-family: var(--font-mono); font-size: 0.7rem; letter-spacing: 0.06em;
  padding: 0.4rem 0.7rem; background: transparent; color: var(--fg-mute);
  border: 0; border-right: 1px solid var(--color-line-dark); cursor: pointer;
}
.seg button:last-child { border-right: 0; }
.seg button[aria-pressed="true"] { background: var(--color-paper); color: var(--color-ink); }
.seg button:hover:not([aria-pressed="true"]) { color: var(--color-paper); }

.country-list { list-style: none; margin: 0.2rem 0 0; padding: 0; }
.country-list li {
  display: grid;
  grid-template-columns: 26px minmax(110px, 1.1fr) minmax(40px, 0.7fr) minmax(90px, 1.6fr) 34px auto;
  gap: 0.7rem;
  align-items: center;
  padding-block: 0.45rem;
  border-bottom: 1px dashed var(--color-line-dark);
}
.country-list li:last-child { border-bottom: 0; }
.c-flag { margin-right: 0.45rem; font-size: 1rem; }
.c-dist { display: flex; gap: 2px; height: 10px; }
.c-dist > span { display: block; min-width: 2px; }
.c-dist > span:first-child { border-radius: 3px 0 0 3px; }
.c-dist > span:last-child { border-radius: 0 3px 3px 0; }
.more-btn {
  align-self: flex-start; margin-top: 0.4rem;
  font-family: var(--font-mono); font-size: 0.7rem; letter-spacing: 0.08em;
  background: transparent; border: 1px solid var(--color-line-dark);
  color: var(--color-paper-2); padding: 0.35rem 0.7rem; cursor: pointer;
}
.more-btn:hover { color: var(--color-spark); border-color: var(--color-spark); }
@media (max-width: 700px) {
  .nv-tiles { grid-template-columns: 1fr 1fr; }
  .country-list li { grid-template-columns: 22px minmax(0, 1fr) minmax(70px, 1fr) 30px auto; gap: 0.5rem; }
  .country-list .rank-bar { display: none; }
}
.h-eyebrow.red { color: var(--color-stamp); }

/* ----- Actor grid ----- */
.actor-grid {
  list-style: none; margin: 0.7rem 0 0; padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 0.6rem;
}
.actor-card {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.55rem 0.7rem;
  background: var(--color-leader-3);
  border: 1px solid var(--color-line-dark);
  text-decoration: none;
  color: inherit;
  transition: border-color .2s ease, transform .25s var(--ease-paper);
  min-width: 0;
}
a.actor-card:hover { border-color: var(--color-paper); transform: translateY(-2px); }
a.actor-card:hover .ac-name { color: var(--color-spark); }
.ac-text { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
.ac-name {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 96, "SOFT" 30, "WONK" 1;
  font-weight: 600;
  font-size: 0.95rem;
  letter-spacing: -0.01em;
  line-height: 1.05;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--color-paper);
  transition: color .2s ease;
}
.ac-text .t-meta {
  font-size: 0.7rem;
  color: var(--color-paper-2);
}
.ac-text .muted { color: var(--fg-mute); }
.ac-avg { color: var(--color-spark); font-weight: 600; }

/* ----- Crew grid (foto / musikk / klipp), distributors / countries / languages ----- */
.crew-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: clamp(1rem, 2vw, 2rem);
}
.crew-col h3 { margin: 0 0 0.4rem; }

/* ----- Genre pair ----- */
.genre-pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2rem;
}

/* ----- Year favourites ----- */
.year-fav-grid {
  list-style: none; margin: 0.5rem 0 0; padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 0.6rem;
}
.yf-card {
  display: grid;
  grid-template-columns: auto auto 1fr;
  gap: 0.6rem 0.7rem;
  align-items: center;
  padding: 0.7rem 0.85rem;
  text-decoration: none;
  color: inherit;
  background: var(--color-leader-3);
  border: 1px solid var(--color-line-dark);
  transition: border-color .2s ease, transform .25s var(--ease-paper);
  min-width: 0;
}
a.yf-card:hover { border-color: var(--color-paper); transform: translateY(-2px); }
a.yf-card:hover .yf-title { color: var(--color-spark); }
.yf-year {
  font-size: 1.5rem;
  letter-spacing: -0.04em;
  line-height: 1;
  color: var(--color-stamp);
  font-variation-settings: "opsz" 144, "SOFT" 30, "WONK" 1;
  font-weight: 800;
  margin: 0;
}
.yf-text { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; }
.yf-title {
  font-family: var(--font-display);
  font-variation-settings: "opsz" 96, "SOFT" 40, "WONK" 1;
  font-weight: 700;
  font-size: 1rem;
  line-height: 1.05;
  letter-spacing: -0.014em;
  color: var(--color-paper);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color .2s ease;
}
.yf-text .t-meta {
  font-size: 0.7rem;
  color: var(--fg-mute);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (max-width: 880px) {
  .grid { grid-template-columns: 1fr; }
  .top-list li { grid-template-columns: 28px minmax(100px, 1fr) auto auto auto; }
  .top-list .bar-wrap { display: none; }
  .scatter-grid, .cloud-grid { grid-template-columns: 1fr; gap: 1rem; }
  .rank-list li { grid-template-columns: 22px auto minmax(0, 1fr) minmax(40px, .8fr) auto auto; gap: 0.5rem; }
  .crew-grid { grid-template-columns: 1fr; gap: 1.5rem; }
  .genre-pair { grid-template-columns: 1fr; gap: 1.5rem; }
}
</style>

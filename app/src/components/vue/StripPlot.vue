<script setup lang="ts">
// One row per terningkast, one dot per review placed by an outside score
// (TMDB, IMDb, RT). Ratings are whole numbers, so a plain scatter piles the
// dots into six solid bars; here each row is jittered vertically, and the
// middle half of the row (box) and its median (tick, joined across rows)
// carry the comparison.
import { computed } from 'vue';
import { u } from '../../lib/url';
import { dieDots, formatDecimal } from '../../lib/format';

interface Point { id: string; slug: string; name: string; birger: number; x: number }
const props = defineProps<{
  points: Point[];
  /** Short source name for tooltips, e.g. "TMDB". */
  source: string;
  /** Axis range; defaults to the data rounded out to whole steps. */
  domain?: [number, number];
  ticks?: number[];
  /** Value formatter for ticks, medians and tooltips. */
  fmt?: (x: number) => string;
  /** Reviews to call out (e.g. the lists under the chart). */
  highlights?: { id: string; tone: 'mild' | 'strict' }[];
}>();

const W = 720, ROW = 46, PADL = 58, PADR = 62, PADT = 18, PADB = 26;
const H = PADT + 6 * ROW + PADB;
const RATINGS = [6, 5, 4, 3, 2, 1];
const fmt = (x: number) => (props.fmt ? props.fmt(x) : formatDecimal(x, 1));

const domain = computed<[number, number]>(() => {
  if (props.domain) return props.domain;
  const xs = props.points.map((p) => p.x);
  return [Math.floor(Math.min(...xs)), Math.ceil(Math.max(...xs))];
});
const ticks = computed(() => {
  if (props.ticks) return props.ticks;
  const [a, b] = domain.value;
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
});
const x = (v: number) => PADL + ((v - domain.value[0]) / (domain.value[1] - domain.value[0])) * (W - PADL - PADR);
const rowY = (rating: number) => PADT + (6 - rating) * ROW + ROW / 2;

// Stable jitter from the id, so dots don't jump between builds.
function jitter(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) / 4294967295) * 2 - 1;
}
const dots = computed(() => props.points.map((p) => ({
  ...p, cx: x(p.x), cy: rowY(p.birger) + jitter(p.id) * ROW * 0.3,
})));

function quantile(sorted: number[], q: number) {
  const i = (sorted.length - 1) * q, lo = Math.floor(i);
  return sorted[lo] + (sorted[Math.ceil(i)] - sorted[lo]) * (i - lo);
}
const rows = computed(() => RATINGS.flatMap((rating) => {
  const xs = props.points.filter((p) => p.birger === rating).map((p) => p.x).sort((a, b) => a - b);
  if (!xs.length) return [];
  return [{ rating, n: xs.length, q1: quantile(xs, 0.25), med: quantile(xs, 0.5), q3: quantile(xs, 0.75) }];
}));
const medianPath = computed(() =>
  rows.value.map((r, i) => `${i ? 'L' : 'M'} ${x(r.med).toFixed(1)} ${rowY(r.rating)}`).join(' '));

const tone = computed(() => new Map((props.highlights ?? []).map((h) => [h.id, h.tone])));
const called = computed(() => dots.value.filter((d) => tone.value.has(d.id)));
</script>

<template>
  <!-- Too small to read below ~560px, so it scrolls sideways on phones instead. -->
  <div class="strip-wrap">
  <svg :viewBox="`0 0 ${W} ${H}`" class="strip" role="img"
       :aria-label="`Birgers terningkast mot ${source}: median per kast ${rows.map((r) => `${r.rating}: ${fmt(r.med)}`).join(', ')}`">
    <!-- x grid + axis -->
    <g v-for="t in ticks" :key="`t${t}`">
      <line :x1="x(t)" :x2="x(t)" :y1="PADT" :y2="H - PADB" class="grid" />
      <text :x="x(t)" :y="H - 8" text-anchor="middle" class="axis">{{ props.fmt ? props.fmt(t) : t }}</text>
    </g>
    <text :x="6" :y="PADT + 4" class="axis head">KAST · ANTALL</text>
    <text :x="W - PADR + 10" :y="PADT + 4" class="axis head">MEDIAN</text>
    <text :x="6" :y="H - 8" class="axis head">{{ source.toUpperCase() }} →</text>

    <!-- rows: mini die, count, box of the middle half -->
    <g v-for="r in rows" :key="`r${r.rating}`">
      <line :x1="PADL" :x2="W - PADR" :y1="rowY(r.rating)" :y2="rowY(r.rating)" class="base" />
      <rect :x="6" :y="rowY(r.rating) - 9" width="18" height="18" rx="4" class="die" />
      <circle v-for="(d, i) in dieDots(r.rating)" :key="i"
              :cx="6 + 3 + d.x * 12" :cy="rowY(r.rating) - 6 + d.y * 12" r="1.5" class="pip" />
      <text :x="30" :y="rowY(r.rating) + 3.5" class="axis">{{ r.n }}</text>
    </g>

    <!-- every review -->
    <a v-for="d in dots" :key="d.id" :href="u(`/reviews/${d.slug}`)">
      <circle :cx="d.cx" :cy="d.cy" r="2.3" class="dot">
        <title>{{ d.name }}: Birger {{ d.birger }}, {{ source }} {{ fmt(d.x) }}</title>
      </circle>
    </a>

    <!-- middle half and median per row, drawn over the dots so dense rows don't hide them -->
    <path :d="medianPath" class="med-line" />
    <g v-for="r in rows" :key="`m${r.rating}`">
      <rect :x="x(r.q1)" :y="rowY(r.rating) - 9" :width="Math.max(2, x(r.q3) - x(r.q1))" height="18"
            rx="9" class="box" />
      <line :x1="x(r.med)" :x2="x(r.med)" :y1="rowY(r.rating) - 11" :y2="rowY(r.rating) + 11" class="med" />
      <text :x="W - PADR + 10" :y="rowY(r.rating) + 4" class="med-label">{{ fmt(r.med) }}</text>
    </g>

    <!-- called-out reviews on top -->
    <a v-for="d in called" :key="`c${d.id}`" :href="u(`/reviews/${d.slug}`)">
      <circle :cx="d.cx" :cy="d.cy" r="4.5" :class="['call', tone.get(d.id)]">
        <title>{{ d.name }}: Birger {{ d.birger }}, {{ source }} {{ fmt(d.x) }}</title>
      </circle>
    </a>
  </svg>
  </div>
</template>

<style scoped>
.strip-wrap { overflow-x: auto; }
.strip { width: 100%; min-width: 560px; height: auto; display: block; }
.grid { stroke: #2C2622; stroke-dasharray: 2 4; }
.base { stroke: #2C2622; }
.axis { font-family: var(--font-mono); font-size: 10px; fill: #7A6F62; }
.head { letter-spacing: 0.12em; font-size: 9px; }
.die { fill: #F4EFE6; }
.pip { fill: #1A1614; }
.box { fill: color-mix(in srgb, #E8B946 10%, transparent); stroke: #E8B946; stroke-width: 1.2; opacity: 0.85; }
.dot { fill: #F4EFE6; opacity: 0.24; cursor: pointer; transition: opacity .15s ease, r .15s ease; }
a:hover .dot { opacity: 1; r: 4.5; }
.med-line { fill: none; stroke: #E8B946; stroke-width: 1.5; opacity: 0.8; }
.med { stroke: #E8B946; stroke-width: 2.5; stroke-linecap: round; }
.med-label { font-family: var(--font-mono); font-size: 12px; font-weight: 600; fill: #F4EFE6; }
.call { stroke: #181312; stroke-width: 2; cursor: pointer; }
.call.mild { fill: #E8B946; }
.call.strict { fill: #D43E2D; }
a:hover .call { r: 6; }
</style>

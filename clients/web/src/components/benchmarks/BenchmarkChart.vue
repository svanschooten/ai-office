<script setup lang="ts">
/** What each model got right, its time and its cost, stacked by test. The tables have the same numbers. */
import type { Benchmark } from '@svanschooten/ai-office-contract';
import { computed } from 'vue';
import { chartOf, ranOn, TESTS, type Bar } from '@/lib/benchmarks';

const props = defineProps<{ results: readonly Benchmark[] }>();
const rows = computed(() => chartOf(props.results));

const partial = computed(() => props.results.some(result => result.tests.length < TESTS.length));

const spoken = (bar: Bar) =>
  [`${bar.title}: ${bar.total}`, ...bar.parts.map(part => `${part.name} ${part.label}`)].join(', ');
</script>

<template>
  <div class="chart">
    <ul class="legend">
      <li v-for="test in TESTS" :key="test.id"><i :class="test.id" aria-hidden="true" />{{ test.name }}</li>
    </ul>
    <div class="row titles" aria-hidden="true">
      <span />
      <div v-for="bar in rows[0]?.bars" :key="bar.title">
        <strong>{{ bar.title }}</strong>
        <div class="muted">{{ bar.about }}</div>
      </div>
    </div>
    <div v-for="{ result, bars } in rows" :key="result.id" class="row">
      <div class="name">
        <strong>{{ result.model }}</strong> <span v-if="result.source === 'own'" class="badge tone-accent">Yours</span>
        <div class="muted">{{ ranOn(result) }}</div>
      </div>
      <div v-for="bar in bars" :key="bar.title" class="metric" role="img" :aria-label="spoken(bar)">
        <span class="metric-title muted">{{ bar.title }}</span>
        <div v-if="bar.length > 0" class="bar" :style="{ '--length': bar.length }">
          <div
            v-for="part in bar.parts.filter(p => p.part > 0)"
            :key="part.test"
            class="part"
            :style="{ width: `${part.part * 100}%` }"
          >
            <i :class="part.test" />
            <span class="tip"><strong>{{ part.label }}</strong> {{ part.name }}</span>
          </div>
        </div>
        <span class="total" :class="{ muted: bar.parts.length === 0 }">{{ bar.total }}</span>
      </div>
    </div>
    <p v-if="partial" class="muted">* Did not do every test, so its time and cost are of fewer.</p>
  </div>
</template>

<style scoped>
/*
 * A color for each test, in the order they are stacked: neighbours stay apart
 * for color-blind readers. `tests/benchmark/chart.ts` has the same ones.
 */
.chart { --haiku: #257de0; --library: #f47230; --announcement: #00b894; --hours: #f2a600; --notes: #ee7fac; --website: #008a17; }
[data-mode='dark'] .chart { --haiku: #338ced; --library: #e76624; --announcement: #00a888; --hours: #d28e05; --notes: #e24d8b; --website: #0aac23; }
.haiku { background: var(--haiku); }
.library { background: var(--library); }
.announcement { background: var(--announcement); }
.hours { background: var(--hours); }
.release-notes { background: var(--notes); }
.website { background: var(--website); }

.legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); margin: var(--space-2) 0 var(--space-3); padding: 0; list-style: none; }
.legend li { display: flex; align-items: center; gap: 6px; }
.legend i { width: 12px; height: 12px; border-radius: 3px; }

.row { display: grid; grid-template-columns: minmax(150px, 1.1fr) repeat(3, minmax(0, 1fr)); column-gap: var(--space-3); align-items: center; padding: 6px 0; }
.muted { font-size: var(--size-label); }
.name { min-width: 0; overflow-wrap: anywhere; }
.metric { display: flex; align-items: center; gap: 6px; min-height: 28px; border-left: 1px solid var(--border-strong); }
.metric-title { display: none; }
.bar { display: flex; gap: min(2px, 2%); width: calc((100% - 82px) * var(--length)); height: 16px; }
.total { white-space: nowrap; }
.total.muted { padding-left: 6px; }

/* The pointer finds a part more easily than it is high */
.part { position: relative; margin: -6px 0; padding: 6px 0; }
.part i { display: block; height: 16px; }
.part:last-child i { border-radius: 0 4px 4px 0; }
.part:hover i { filter: brightness(1.15); }
.tip { display: none; position: absolute; z-index: 5; bottom: 100%; left: 50%; transform: translateX(-50%); padding: 4px 8px; background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--radius); white-space: nowrap; pointer-events: none; }
.part:hover .tip { display: block; }

@media (max-width: 760px) {
  .titles { display: none; }
  .row { grid-template-columns: minmax(0, 1fr); padding: var(--space-2) 0; }
  .metric { border-left: 0; }
  .metric-title { display: block; flex: 0 0 84px; }
  .bar { width: calc((100% - 178px) * var(--length)); }
}
</style>

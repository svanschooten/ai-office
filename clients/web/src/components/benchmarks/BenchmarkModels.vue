<script setup lang="ts">
/** Some results beside each other: how each does in every test, and what swaps say of each position. */
import type { Benchmark } from '@svanschooten/ai-office-contract';
import { computed, ref } from 'vue';
import {
  aboutOf,
  duration,
  MEASURES,
  modelsOf,
  MOST_MODELS,
  scaleOf,
  swapsOf,
  TESTS,
  totalOf,
  type MeasureId,
} from '@/lib/benchmarks';
import { cost } from '@/lib/format';
import RoundBar from './RoundBar.vue';

const props = defineProps<{
  /** Those to choose from. */
  results: readonly Benchmark[];
  chosen: readonly Benchmark[];
  /** Also those the filters hide, for the swaps. */
  all: readonly Benchmark[];
}>();
const emit = defineEmits<{ choose: [ids: string[]] }>();

const measured = ref<MeasureId>('checks');
const measure = computed(() => MEASURES.find(({ id }) => id === measured.value)!);

const has = (id: string) => props.chosen.some(result => result.id === id);
function toggle(id: string) {
  const ids = props.chosen.map(result => result.id);
  emit('choose', has(id) ? ids.filter(other => other !== id) : [...ids, id]);
}
/** One has to stay, and more than a few can't be read. */
const fixed = (id: string) => (has(id) ? props.chosen.length === 1 : props.chosen.length >= MOST_MODELS);

const rows = computed(() =>
  TESTS.flatMap(test => {
    const cells = props.chosen.map(result => {
      const own = result.tests.find(t => t.test === test.id);
      return own && measure.value.of(own);
    });
    const known = cells.filter(cell => cell !== undefined);
    return known.length === 0 ? [] : [{ ...test, cells, scale: scaleOf(measured.value, known) }];
  })
);

/** Of the tests that all of them did: any other sum would favor who did fewer. */
const together = computed(() => {
  const ids = TESTS.map(({ id }) => id).filter(id => props.chosen.every(r => r.tests.some(t => t.test === id)));
  return {
    count: ids.length,
    totals: props.chosen.map(({ id, tests }) => {
      const total = totalOf(tests.filter(t => ids.includes(t.test)));
      return { id, ...total };
    }),
  };
});

const swaps = computed(() => swapsOf(props.chosen, props.all));
</script>

<template>
  <div class="panel stack-3">
    <div class="stack">
      <h3>Models</h3>
      <div class="choices" role="group" aria-label="Models to compare">
        <button
          v-for="result in results"
          :key="result.id"
          type="button"
          class="choice"
          :aria-pressed="has(result.id)"
          :disabled="fixed(result.id)"
          @click="toggle(result.id)"
        >
          <strong>{{ modelsOf(result) }}</strong>
          <span v-if="result.source === 'own'" class="badge tone-accent">Yours</span>
          <span class="muted">{{ aboutOf(result) }}</span>
        </button>
      </div>
      <p class="muted">Up to {{ MOST_MODELS }} beside each other.</p>
    </div>
  </div>

  <div class="panel stack-3">
    <div class="head">
      <h3>In each test</h3>
      <div class="segmented" role="group" aria-label="What to compare">
        <button v-for="{ id, name } in MEASURES" :key="id" type="button" :aria-pressed="measured === id" @click="measured = id">
          {{ name }}
        </button>
      </div>
    </div>
    <div class="table-wrap">
      <table class="table models" :aria-label="`${measure.name} in each test`" :style="{ '--models': chosen.length }">
        <thead>
          <tr>
            <th>Test</th>
            <th v-for="result in chosen" :key="result.id">
              <span class="model">{{ modelsOf(result) }}</span>
              <div class="muted">{{ aboutOf(result) }}</div>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ id, kind, name, what, cells, scale } in rows" :key="id" :class="`kind-${kind}`">
            <th scope="row" :title="what">{{ name }}</th>
            <td v-for="(cell, i) in cells" :key="chosen[i]!.id">
              <RoundBar v-if="cell" :measure="cell" :scale="scale" />
              <span v-else class="muted">not done</span>
            </td>
          </tr>
        </tbody>
        <tfoot v-if="together.count > 0">
          <tr>
            <th scope="row">Together<div class="muted">{{ together.count === 1 ? '1 test' : `${together.count} tests` }} that all did</div></th>
            <td v-for="total in together.totals" :key="total.id">
              {{ total.checksPassed }} of {{ total.checksTotal }} checks, {{ total.completed }} of {{ total.rounds }} completed
              <div class="muted">{{ duration(total.seconds) }}<template v-if="total.cost !== undefined"> and {{ cost(total.cost) }}</template> a round</div>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
    <p class="muted">
      <template v-if="measured !== 'checks'">Less is better, and only bars in the same row compare. </template>
      A line on or beside a bar is one round, where they differ.
    </p>
  </div>

  <div class="panel stack">
    <h3>In each position</h3>
    <p class="muted">
      In a swap one position has another model, and the rest of the team stays the same. Beside it is its base run, in
      the tests that both did with the same team. Over a few rounds, a difference is a hint and no more.
    </p>
    <div v-if="swaps.length" class="table-wrap">
      <table class="table swaps" aria-label="Swaps">
        <thead>
          <tr>
            <th>Position</th>
            <th>Its model</th>
            <th>The rest of the team</th>
            <th class="num">Tests</th>
            <th class="num">Checks</th>
            <th class="num">Without the swap</th>
            <th class="num">Time</th>
            <th class="num">Without the swap</th>
            <th class="num">Cost</th>
            <th class="num">Without the swap</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ result, position, model, team, tests, now, base } in swaps" :key="result.id">
            <td>{{ position }}</td>
            <td class="mono">{{ model }}</td>
            <td class="mono">{{ team }}</td>
            <td class="num">{{ tests }}</td>
            <td class="num">{{ now.checksPassed }}/{{ now.checksTotal }}</td>
            <td class="num">{{ base.checksPassed }}/{{ base.checksTotal }}</td>
            <td class="num">{{ duration(now.seconds) }}</td>
            <td class="num">{{ base.seconds === undefined ? 'other hardware' : duration(base.seconds) }}</td>
            <td class="num">{{ cost(now.cost) }}</td>
            <td class="num">{{ cost(base.cost) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <template v-else>
      <p>There is no swap with these models yet. To see what another model does as the coder, for example:</p>
      <pre class="mono">ai-office benchmark run --against {{ chosen[0]?.id }} --swap coder=qwen3.5-9b</pre>
    </template>
  </div>
</template>

<style scoped>
.panel { min-width: 0; grid-template-columns: minmax(0, 1fr); }
.muted { font-size: var(--size-label); }
.head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--space-2); }
.segmented { flex-wrap: wrap; }
.choices { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.choice {
  display: grid; justify-items: start; gap: 2px; padding: 6px 10px; max-width: 100%; text-align: left; overflow-wrap: anywhere;
  font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--radius); cursor: pointer;
}
.choice[aria-pressed='true'] { border-color: var(--accent-fg); box-shadow: inset 0 0 0 1px var(--accent-fg); background: color-mix(in srgb, var(--accent-fill) 12%, transparent); }
.choice:disabled { cursor: not-allowed; }
.choice:disabled:not([aria-pressed='true']) { opacity: 0.55; }
.models { table-layout: fixed; min-width: calc(130px + 170px * var(--models)); }
.models th:first-child { width: 130px; }
.models thead th { vertical-align: bottom; }
.models th .model { text-transform: none; letter-spacing: 0; color: var(--text); font-size: var(--size-body); overflow-wrap: anywhere; }
.models th .muted { text-transform: none; letter-spacing: 0; font-weight: 400; }
.models tbody th, .models tfoot th { text-transform: none; letter-spacing: 0; font-size: var(--size-body); color: var(--text); border-bottom-color: var(--border); }
.models td, .models tbody th { vertical-align: middle; }
.swaps { min-width: 900px; }
.swaps td.num { white-space: nowrap; }
pre { margin: 0; padding: var(--space-2) var(--space-3); background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius); overflow-x: auto; }
</style>

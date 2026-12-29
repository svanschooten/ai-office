<script setup lang="ts">
/** How models compare on the same tests, by test or by model: the published results, this office's own, and how to add one. */
import type { Benchmark } from '@svanschooten/ai-office-contract';
import { computed } from 'vue';
import { useBenchmarks } from '@/api/queries';
import BenchmarkChart from '@/components/benchmarks/BenchmarkChart.vue';
import BenchmarkModels from '@/components/benchmarks/BenchmarkModels.vue';
import BenchmarkTable from '@/components/benchmarks/BenchmarkTable.vue';
import BenchmarkTestChart from '@/components/benchmarks/BenchmarkTestChart.vue';
import BenchmarkTotals from '@/components/benchmarks/BenchmarkTotals.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import {
  best,
  byEra,
  chartOf,
  FIRST_VIEW,
  isBase,
  MORE,
  offered,
  shownOf,
  TESTS,
  type Era,
  type EraGroup,
  type More,
  type View,
} from '@/lib/benchmarks';

const GUIDE = 'https://github.com/svanschooten/ai-office/blob/master/docs/testing.md#benchmark';

/** The page keeps it in its address; in the building it lasts as long as the panel is open. */
const view = defineModel<View>('view', { default: () => FIRST_VIEW });
const change = (more: Partial<View>) => (view.value = { ...view.value, ...more });

const benchmarks = useBenchmarks();
const all = computed(() => benchmarks.data.value?.results ?? []);
const eras = computed(() => byEra(all.value));
const current = computed(() => eras.value.find(({ era }) => era === 'current')?.results ?? []);
const others = computed(() => eras.value.filter(({ era }) => era !== 'current'));

/** With a filter that is on, so that it can be turned off again. */
const filters = computed(() => {
  const useful = offered(all.value);
  return MORE.filter(({ id }) => useful.includes(id) || view.value.more.includes(id));
});
const flip = (id: More) => {
  const { more } = view.value;
  change({ more: more.includes(id) ? more.filter(other => other !== id) : [...more, id] });
};

const shown = computed(() => shownOf(current.value, view.value));
const bases = computed(() => shown.value.filter(isBase));

const test = computed(() => TESTS.find(({ id }) => id === view.value.test));
const rows = computed(() =>
  shown.value
    .flatMap(result => result.tests.filter(t => t.test === view.value.test).map(own => ({ result, test: own })))
    .sort((a, b) => best(a.test, b.test))
);

/** A linked one is there even when the filters hide it. */
const choices = computed(() => {
  const ids = new Set([...shown.value.map(r => r.id), ...view.value.models]);
  return current.value.filter(result => ids.has(result.id));
});
const chosen = computed(() => {
  const named = view.value.models.flatMap(id => choices.value.find(result => result.id === id) ?? []);
  // At first the three best
  return named.length > 0 ? named : ranked(choices.value).slice(0, 3);
});
const ranked = (results: readonly Benchmark[]) => chartOf(results).map(({ result }) => result);

/** What of another era a view asks for: of one test only that. */
const testsOf = ({ tests }: EraGroup) =>
  tests
    .filter(({ id }) => view.value.test === '' || id === view.value.test)
    .map(own => ({ ...own, rows: own.rows.filter(({ result }) => shownOf([result], view.value).length > 0) }))
    .filter(own => own.rows.length > 0);

const HEADINGS: Record<Era, string> = {
  current: 'Results',
  newer: 'Newer versions of the tests',
  older: 'Older versions of the tests',
  before: 'Earlier numbers',
};
</script>

<template>
  <ErrorNote :error="benchmarks.error.value" />
  <div v-for="file in benchmarks.data.value?.invalid ?? []" :key="file.file" class="note tone-warn">
    <span><code>{{ file.file }}</code> is not a valid result: {{ file.error }}</span>
  </div>

  <div v-if="all.length" class="controls">
    <div class="segmented" role="group" aria-label="Compare">
      <button type="button" :aria-pressed="view.by === 'test'" @click="change({ by: 'test' })">By test</button>
      <button type="button" :aria-pressed="view.by === 'model'" @click="change({ by: 'model' })">By model</button>
    </div>
    <label v-if="view.by === 'test'" class="pick">
      <span>Test</span>
      <select class="select" :value="view.test" @change="change({ test: ($event.target as HTMLSelectElement).value as View['test'] })">
        <option value="">All together</option>
        <option v-for="{ id, name } in TESTS" :key="id" :value="id">{{ name }}</option>
      </select>
    </label>
    <label class="pick">
      <span>Ran</span>
      <select class="select" :value="view.runs" @change="change({ runs: ($event.target as HTMLSelectElement).value as View['runs'] })">
        <option value="">Anywhere</option>
        <option value="local">On own hardware</option>
        <option value="hosted">At a provider</option>
      </select>
    </label>
    <label v-for="{ id, name, about } in filters" :key="id" class="check" :title="about">
      <input type="checkbox" :checked="view.more.includes(id)" @change="flip(id)" />
      {{ name }}
    </label>
  </div>

  <p v-if="benchmarks.data.value && current.length === 0" class="empty">
    Nobody has published a result of these tests yet, and you have none.
  </p>
  <p v-else-if="benchmarks.data.value && (view.by === 'model' ? choices : test ? rows : shown).length === 0" class="empty">
    No results of this kind yet.
  </p>
  <section v-else-if="current.length" class="stack-3" :aria-label="HEADINGS.current">
    <p class="muted">
      Time, tokens and cost are of one round, the median when there were more. A model never does quite the same
      twice, so small differences say little.
    </p>
    <BenchmarkModels
      v-if="view.by === 'model'"
      :results="choices"
      :chosen="chosen"
      :all="all"
      @choose="change({ models: $event })"
    />
    <div v-else-if="test" class="panel stack-3">
      <div>
        <h2>{{ test.name }}</h2>
        <p class="muted">{{ test.what }}</p>
      </div>
      <BenchmarkTestChart :name="test.name" :kind="test.kind" :rows="rows" />
      <BenchmarkTable :name="test.name" :rows="rows" />
    </div>
    <div v-else class="panel stack-3">
      <h2>All tests together</h2>
      <BenchmarkChart v-if="bases.length" :results="bases" />
      <BenchmarkTotals :results="ranked(shown)" />
    </div>
  </section>

  <template v-if="view.by === 'test' && view.more.includes('earlier')">
    <template v-for="group in others" :key="group.era">
      <section v-if="testsOf(group).length" class="stack-3" :aria-label="HEADINGS[group.era]">
        <div>
          <h2>{{ HEADINGS[group.era] }}</h2>
          <p class="muted">
            <template v-if="group.era === 'newer'">
              Made by a newer office, with tests that changed since. Update yours to compare with them.
            </template>
            <template v-else>Made with other tests or settings, so don't compare these with newer results.</template>
          </p>
        </div>
        <div v-for="own in testsOf(group)" :key="own.id" class="panel">
          <h3>{{ own.name }}</h3>
          <p class="muted">{{ own.what }}</p>
          <BenchmarkTable :name="own.name" :rows="own.rows" />
        </div>
      </section>
    </template>
  </template>

  <section class="panel stack">
    <h2>Test a model yourself</h2>
    <p>
      It runs in a terminal on the machine of your office, in temporary offices, and can take hours. Your result shows up here, and
      nobody else sees it until you share it. <a :href="GUIDE" target="_blank" rel="noopener noreferrer">How it works</a>
    </p>
    <pre class="mono">ai-office benchmark run --base --model qwen3.5-4b --hardware "RTX 3060, 12 GB"</pre>
    <p>Or test your own office, with its templates and models:</p>
    <pre class="mono">ai-office benchmark run</pre>
  </section>
</template>

<style scoped>
/* The tables scroll within their panel, not the page */
section { grid-template-columns: minmax(0, 1fr); min-width: 0; }
.panel { min-width: 0; grid-template-columns: minmax(0, 1fr); }
.controls { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
.controls .segmented button { padding: 7px 12px; }
.pick, .check { display: flex; align-items: center; gap: 6px; }
.pick .select { width: auto; }
pre { margin: 0; padding: var(--space-2) var(--space-3); background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius); overflow-x: auto; }
</style>

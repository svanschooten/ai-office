<script setup lang="ts">
/** How models compare on the same tests: the published results, this office's own, and how to add one. */
import { computed } from 'vue';
import { useBenchmarks } from '@/api/queries';
import BenchmarkChart from '@/components/benchmarks/BenchmarkChart.vue';
import BenchmarkTable from '@/components/benchmarks/BenchmarkTable.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import { byEra, isBase, type Era, type EraGroup } from '@/lib/benchmarks';

const GUIDE = 'https://github.com/svanschooten/ai-office/blob/master/docs/testing.md#benchmark';

const benchmarks = useBenchmarks();
const groups = computed(() => byEra(benchmarks.data.value?.results ?? []));

const bases = ({ results }: EraGroup) => results.filter(isBase);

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

  <p v-if="benchmarks.data.value && groups[0]?.era !== 'current'" class="empty">
    Nobody has published a result of these tests yet, and you have none.
  </p>
  <section v-for="group in groups" :key="group.era" class="stack-3" :aria-label="HEADINGS[group.era]">
    <div>
      <h2>{{ HEADINGS[group.era] }}</h2>
      <p class="muted">
        <template v-if="group.era === 'current'">
          Time, tokens and cost are of one round, the median when there were more. A model never does quite the same
          twice, so small differences say little.
        </template>
        <template v-else-if="group.era === 'newer'">
          Made by a newer office, with tests that changed since. Update yours to compare with them.
        </template>
        <template v-else>Made with other tests or settings, so don't compare these with newer results.</template>
      </p>
    </div>
    <div v-if="group.era === 'current' && bases(group).length" class="panel">
      <h3>At a glance</h3>
      <BenchmarkChart :results="bases(group)" />
    </div>
    <div v-for="test in group.tests" :key="test.id" class="panel">
      <h3>{{ test.name }}</h3>
      <p class="muted">{{ test.what }}</p>
      <BenchmarkTable :name="test.name" :rows="test.rows" />
    </div>
  </section>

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
.panel { min-width: 0; }
pre { margin: 0; padding: var(--space-2) var(--space-3); background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius); overflow-x: auto; }
</style>

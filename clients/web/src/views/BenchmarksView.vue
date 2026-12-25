<script setup lang="ts">
/** How models compare on the same six tests: the published results, and this office's own. */
import { computed } from 'vue';
import { useBenchmarks } from '@/api/queries';
import BenchmarkChart from '@/components/benchmarks/BenchmarkChart.vue';
import BenchmarkTable from '@/components/benchmarks/BenchmarkTable.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import { byVersion } from '@/lib/benchmarks';

const GUIDE = 'https://github.com/svanschooten/ai-office/blob/master/docs/testing.md#benchmark';

const benchmarks = useBenchmarks();
const groups = computed(() => byVersion(benchmarks.data.value?.results ?? []));
const current = computed(() => benchmarks.data.value?.currentVersion);

function heading(version: number): string {
  if (version === current.value) return 'Results';
  return version === 0 ? 'Earlier numbers' : `Version ${version} of the tests`;
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Benchmarks</h1>
        <p class="sub">How well a team does with one model, on the same six tests: published results, and yours.</p>
      </div>
    </div>
    <ErrorNote :error="benchmarks.error.value" />
    <div v-for="file in benchmarks.data.value?.invalid ?? []" :key="file.file" class="note tone-warn">
      <span><code>{{ file.file }}</code> is not a valid result: {{ file.error }}</span>
    </div>

    <p v-if="benchmarks.data.value && groups[0]?.version !== current" class="empty">
      Nobody has published a result of these tests yet, and you have none.
    </p>
    <section v-for="group in groups" :key="group.version" class="stack-3" :aria-label="heading(group.version)">
      <div>
        <h2>{{ heading(group.version) }}</h2>
        <p class="muted">
          <template v-if="group.version === current">
            Time, tokens and cost are of one round, the median when there were more. A model never does quite the same
            twice, so small differences say little.
          </template>
          <template v-else>Made with other tests or settings, so don't compare these with newer results.</template>
        </p>
      </div>
      <div v-if="group.version === current" class="panel">
        <h3>At a glance</h3>
        <BenchmarkChart :results="group.results" />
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
        It runs from the source of AI.Office, in temporary offices, and can take hours. Your result shows up here, and
        nobody else sees it until you share it. <a :href="GUIDE" target="_blank" rel="noopener noreferrer">How it works</a>
      </p>
      <pre class="mono">npm run benchmark -- --model qwen3.5-4b --hardware "RTX 3060, 12 GB"</pre>
    </section>
  </div>
</template>

<style scoped>
/* The tables scroll within their panel, not the page */
section { grid-template-columns: minmax(0, 1fr); min-width: 0; }
.panel { min-width: 0; }
pre { margin: 0; padding: var(--space-2) var(--space-3); background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius); overflow-x: auto; }
</style>

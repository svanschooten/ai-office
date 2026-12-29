<script setup lang="ts">
/** Runs of the benchmark on the office's machine: start one, follow it, stop it, and go on with it. */
import type { Benchmark, BenchmarkPreview, BenchmarkRun, PostBenchmarkRunsBody } from '@svanschooten/ai-office-contract';
import { useQueryClient } from '@tanstack/vue-query';
import { computed, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useBenchmarkRuns } from '@/api/queries';
import BenchmarkRunForm from '@/components/benchmarks/BenchmarkRunForm.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { TESTS } from '@/lib/benchmarks';

const GUIDE = 'https://github.com/svanschooten/ai-office/blob/master/docs/testing.md#benchmark';

defineProps<{ results: readonly Benchmark[] }>();

const client = useQueryClient();
const runs = useBenchmarkRuns();
const items = computed(() => runs.data.value?.items ?? []);
const running = computed(() => items.value.filter(({ state }) => state === 'running'));
const starting = computed(() => runs.data.value?.starting === true);
/** The newest that didn't get to its end; older ones are in the terminal. */
const unfinished = computed(() => items.value.filter(({ state }) => state === 'stopped' || state === 'ended').slice(0, 3));

const done = computed(() => items.value.reduce((sum, own) => sum + own.done, 0));
// Its results are in the graphs as soon as they are there
watch(done, () => void client.invalidateQueries({ queryKey: keys.benchmarks }));

const { busy, error, run } = useAction();
/** What was asked about, and what the office says it takes. */
const asked = ref<{ request: PostBenchmarkRunsBody; preview: BenchmarkPreview }>();
const limits = ref<Record<string, number | ''>>({});

function ask(request: PostBenchmarkRunsBody) {
  asked.value = undefined;
  void run(async () => {
    asked.value = { request, preview: await api.postBenchmarkRunsPreview(request) };
  });
}
function goOn({ id, maxCost }: BenchmarkRun) {
  const limit = limits.value[id] ?? maxCost;
  ask({ resume: id, ...(typeof limit === 'number' ? { maxCost: limit } : {}) });
}
function start() {
  const { request } = asked.value!;
  void run(async () => {
    await api.postBenchmarkRuns(request);
    asked.value = undefined;
  }, [keys.benchmarkRuns]);
}
const stop = (id?: string) => run(() => api.postBenchmarkRunsStop(id === undefined ? {} : { id }), [keys.benchmarkRuns]);

const nameOf = (test: string) => TESTS.find(({ id }) => id === test)?.name ?? test;
const dollars = (n: number) => `$${n.toFixed(2)}`;
const sentences = computed(() => {
  const { what, done: before, uses, time, cost } = asked.value?.preview ?? {};
  return [what, before, uses, time, cost].filter(text => text !== undefined);
});
</script>

<template>
  <section class="panel stack-3 runs">
    <div>
      <h2>Test a model yourself</h2>
      <p class="muted">
        It runs on the machine of your office, in temporary offices of its own, and can take hours. Your result shows up
        here, and nobody else sees it until you share it.
        <a :href="GUIDE" target="_blank" rel="noopener noreferrer">How it works</a>
      </p>
    </div>

    <div v-for="own in running" :key="own.id" class="stack run" role="status">
      <div class="row">
        <strong>{{ own.model ?? 'Your own office' }}</strong>
        <span class="badge tone-info">Running</span>
        <span>{{ own.done }} of {{ own.projects }} done<template v-if="own.cost !== undefined">, {{ dollars(own.cost) }} so far<template v-if="own.maxCost !== undefined"> of {{ dollars(own.maxCost) }} at most</template></template></span>
        <button v-if="may('admin')" type="button" class="button small danger" :disabled="busy" @click="stop(own.id)">Stop</button>
      </div>
      <progress :value="own.done" :max="own.projects" :aria-label="`${own.done} of ${own.projects} projects done`" />
      <p v-if="own.now" class="muted">
        At work on {{ nameOf(own.now.test) }}, round {{ own.now.round }}, since <RelTime :at="own.now.since" />.
      </p>
    </div>
    <div v-if="starting" class="row" role="status">
      <span class="badge tone-info">Starting</span>
      It looks whether the models can be reached.
      <button v-if="may('admin')" type="button" class="button small danger" :disabled="busy" @click="stop()">Stop</button>
    </div>
    <p v-if="runs.data.value?.failed" class="note tone-danger">It could not start: {{ runs.data.value.failed }}</p>

    <template v-if="running.length === 0 && !starting">
      <div v-for="own in unfinished" :key="own.id" class="stack run">
        <div class="row">
          <strong>{{ own.model ?? 'Your own office' }}</strong>
          <span class="badge tone-warn">{{ own.state === 'stopped' ? 'Stopped' : 'Ended early' }}</span>
          <span>{{ own.done }} of {{ own.projects }} done, started <RelTime :at="own.startedAt" /></span>
        </div>
        <p v-if="own.problem" class="muted">{{ own.problem }}</p>
        <div v-if="may('admin')" class="row">
          <label v-if="own.maxCost !== undefined" class="row">
            Stop at a cost of $
            <input
              class="input limit"
              type="number"
              min="0.01"
              step="any"
              :value="limits[own.id] ?? own.maxCost"
              @input="limits[own.id] = ($event.target as HTMLInputElement).valueAsNumber || ''"
            />
            in all
          </label>
          <button type="button" class="button small" :disabled="busy" @click="goOn(own)">Go on with it</button>
        </div>
      </div>
      <BenchmarkRunForm v-if="may('admin') && runs.data.value" :results="results" :busy="busy" @ask="ask" @change="asked = undefined" />
      <template v-else-if="!runs.isLoading.value">
        <p>In a terminal on that machine:</p>
        <pre class="mono">ai-office benchmark run --tests quick</pre>
      </template>
    </template>

    <ErrorNote :error="error" />
    <div v-if="asked" class="stack asked" role="status">
      <p v-for="text in sentences" :key="text">{{ text }}</p>
      <p v-for="note in asked.preview.notes" :key="note" class="note tone-warn">{{ note }}</p>
      <div>
        <button type="button" class="button primary" :disabled="busy" @click="start">
          {{ asked.preview.maxCost === undefined ? 'Start' : `Start, for ${dollars(asked.preview.maxCost)} at most` }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
section, .stack { grid-template-columns: minmax(0, 1fr); min-width: 0; }
.run, .asked { padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius); }
progress { width: 100%; accent-color: var(--accent-fill); }
.limit { width: 90px; }
pre { margin: 0; padding: var(--space-2) var(--space-3); background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius); overflow-x: auto; }
</style>

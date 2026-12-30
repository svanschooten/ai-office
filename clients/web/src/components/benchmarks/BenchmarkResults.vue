<script setup lang="ts">
/** How models compare on the same tests: the published and shared results, this office's own, and how to add one. */
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useBenchmarks } from '@/api/queries';
import BenchmarkCompare from '@/components/benchmarks/BenchmarkCompare.vue';
import BenchmarkJudge from '@/components/benchmarks/BenchmarkJudge.vue';
import BenchmarkRuns from '@/components/benchmarks/BenchmarkRuns.vue';
import BenchmarkShare from '@/components/benchmarks/BenchmarkShare.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { FIRST_VIEW, type View } from '@/lib/benchmarks';

/** The page keeps it in its address; in the building it lasts as long as the panel is open. */
const view = defineModel<View>('view', { default: () => FIRST_VIEW });
const benchmarks = useBenchmarks();

const { busy, error, run } = useAction();
const share = (on: boolean) => run(() => api.patchSettings({ benchmarks: { shared: on } }), [keys.benchmarks, keys.settings]);
</script>

<template>
  <ErrorNote :error="benchmarks.error.value ?? error" />
  <div v-for="file in benchmarks.data.value?.invalid ?? []" :key="file.file" class="note tone-warn">
    <span><code>{{ file.file }}</code> is not a valid result: {{ file.error }}</span>
  </div>

  <BenchmarkCompare v-if="benchmarks.data.value" v-model:view="view" :results="benchmarks.data.value.results" />

  <BenchmarkJudge />

  <BenchmarkShare v-if="benchmarks.data.value" :results="benchmarks.data.value.results" />

  <section v-if="benchmarks.data.value?.shared" class="panel stack shared">
    <h2>Shared results</h2>
    <label class="row">
      <input
        type="checkbox"
        :checked="benchmarks.data.value.shared.enabled"
        :disabled="busy || !may('admin')"
        @change="share(!benchmarks.data.value.shared.enabled)"
      />
      Show the results that others shared
    </label>
    <p class="muted">
      Your office fetches them from the website of AI.Office when someone opens this page, at most once a day. It sends
      nothing about you or your office.
      <template v-if="benchmarks.data.value.shared.checkedAt">
        Last checked <RelTime :at="benchmarks.data.value.shared.checkedAt" />.
      </template>
      <template v-if="benchmarks.data.value.shared.newer">
        To see all of {{ benchmarks.data.value.shared.newer }} of them, update your office.
      </template>
    </p>
    <p v-if="benchmarks.data.value.shared.error" class="muted">
      They can't be fetched now: {{ benchmarks.data.value.shared.error }}. The office tries again in an hour.
    </p>
  </section>

  <BenchmarkRuns v-if="benchmarks.data.value" :results="benchmarks.data.value.results" />
</template>

<style scoped>
section { grid-template-columns: minmax(0, 1fr); min-width: 0; }
</style>

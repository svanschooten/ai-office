<script setup lang="ts">
/** How the results compare in one test. The table under it has the same numbers. */
import { computed } from 'vue';
import { aboutOf, MEASURES, modelsOf, scaleOf, type Kind, type Row } from '@/lib/benchmarks';
import RoundBar from './RoundBar.vue';

const props = defineProps<{ name: string; kind: Kind; rows: readonly Row[] }>();

const scales = computed(() => MEASURES.map(({ id, of }) => scaleOf(id, props.rows.map(row => of(row.test)))));
const marks = computed(() => props.rows.some(({ test }) => MEASURES.some(({ of }) => of(test).rounds.length > 0)));
const roundsOf = (n: number) => `${n} ${n === 1 ? 'round' : 'rounds'}`;
</script>

<template>
  <div class="test-chart" :class="`kind-${kind}`" role="table" :aria-label="`${name}, compared`">
    <div class="row titles" role="row">
      <span role="columnheader">Model</span>
      <div v-for="{ id, name: title, about } in MEASURES" :key="id" role="columnheader">
        <strong>{{ title }}</strong>
        <div class="muted">{{ about }}</div>
      </div>
    </div>
    <div v-for="{ result, test } in rows" :key="result.id" class="row" role="row">
      <div class="name" role="rowheader">
        <strong>{{ modelsOf(result) }}</strong> <span v-if="result.source === 'own'" class="badge tone-accent">Yours</span>
        <div class="muted">{{ aboutOf(result) }}, {{ roundsOf(test.rounds) }}</div>
      </div>
      <div v-for="(measure, i) in MEASURES" :key="measure.id" role="cell">
        <span class="metric-title muted" aria-hidden="true">{{ measure.name }}</span>
        <RoundBar :measure="measure.of(test)" :scale="scales[i]!" />
      </div>
    </div>
    <p v-if="marks" class="muted">A line on or beside a bar is one round. The further they are apart, the less one round says.</p>
  </div>
</template>

<style scoped>
/* By its own width: in the building it is in a panel */
.test-chart { container-type: inline-size; }
.row { display: grid; grid-template-columns: minmax(150px, 1.2fr) repeat(4, minmax(0, 1fr)); gap: 0 var(--space-3); align-items: center; padding: 6px 0; }
.muted { font-size: var(--size-label); }
.name { min-width: 0; overflow-wrap: anywhere; }
.titles { align-items: end; }
.metric-title { display: none; }

@container (max-width: 760px) {
  .titles { display: none; }
  .row { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: var(--space-1); padding: var(--space-2) 0; border-bottom: 1px solid var(--border); }
  .name { grid-column: 1 / -1; }
  .metric-title { display: block; }
}
@container (max-width: 400px) {
  .row { grid-template-columns: minmax(0, 1fr); }
}
</style>

<script setup lang="ts">
/** The runs of a routine: the newest first, with what came of them and what they used. */
import { computed, ref } from 'vue';
import { useRoutineRuns } from '@/api/queries';
import { cost, tokens } from '@/lib/format';
import { dayAndTime, remarkOf, runLook } from '@/lib/routines';
import ErrorNote from '../ErrorNote.vue';
import StateBadge from '../StateBadge.vue';

const props = defineProps<{ id: string }>();
const runs = useRoutineRuns(() => props.id);
const STEP = 10;
const shown = ref(STEP);
const rows = computed(() => (runs.data.value ?? []).slice(0, shown.value));
</script>

<template>
  <ErrorNote :error="runs.error.value" />
  <p v-if="runs.data.value?.length === 0" class="empty">It has not run yet.</p>
  <div v-else-if="rows.length > 0" class="table-wrap">
    <table class="table">
      <thead><tr><th>Started</th><th>Result</th><th class="num">Tokens</th><th class="num">Cost</th><th>Remark</th></tr></thead>
      <tbody>
        <tr v-for="run in rows" :key="run.number">
          <td>{{ dayAndTime(run.startedAt) }}</td>
          <td><StateBadge :look="runLook(run.outcome)" /></td>
          <td class="num">{{ run.tokens === 0 ? '–' : tokens(run.tokens) }}</td>
          <td class="num">{{ run.cost === 0 ? '–' : cost(run.cost) }}</td>
          <td class="remark">{{ remarkOf(run) }} <RouterLink v-if="run.projectId" :to="`/projects/${run.projectId}`">What it made</RouterLink></td>
        </tr>
      </tbody>
    </table>
  </div>
  <button v-if="(runs.data.value?.length ?? 0) > shown" type="button" class="button small" @click="shown += STEP">Show older</button>
</template>

<style scoped>
.remark { overflow-wrap: anywhere; }
</style>

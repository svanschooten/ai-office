<script setup lang="ts">
/** What each result came to over all the tests it did: the numbers of the graph, and of swaps and own offices. */
import type { Benchmark } from '@svanschooten/ai-office-contract';
import { computed } from 'vue';
import { duration, modelsOf, ranOn, TESTS, totalOf } from '@/lib/benchmarks';
import { cost } from '@/lib/format';

const props = defineProps<{ results: readonly Benchmark[] }>();
const rows = computed(() => props.results.map(result => ({ result, total: totalOf(result.tests) })));
</script>

<template>
  <div class="table-wrap">
    <table class="table" aria-label="All tests together">
      <thead>
        <tr>
          <th>Model</th>
          <th>Ran on</th>
          <th>AI.Office</th>
          <th class="num">Tests</th>
          <th class="num">Completed</th>
          <th class="num">Checks</th>
          <th class="num">Time</th>
          <th class="num">Cost</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="{ result, total } in rows" :key="result.id">
          <td>
            <span class="mono">{{ modelsOf(result) }}</span>
            {{ ' ' }}<span v-if="result.source === 'own'" class="badge tone-accent">Yours</span>
          </td>
          <td>{{ ranOn(result) }}</td>
          <td>{{ result.officeVersion }}</td>
          <td class="num">{{ result.tests.length }}/{{ TESTS.length }}</td>
          <td class="num">{{ total.completed }}/{{ total.rounds }}</td>
          <td class="num">{{ total.checksPassed }}/{{ total.checksTotal }}</td>
          <td class="num">{{ duration(total.seconds) }}</td>
          <td class="num">{{ cost(total.cost) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.table { min-width: 680px; }
.table td.num { white-space: nowrap; }
</style>

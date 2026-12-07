<script setup lang="ts">
import { computed, ref } from 'vue';
import { useProjects, useUsage } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import { cost, tokens } from '@/lib/format';

const projects = useProjects();
const project = ref<string>('');
const usage = useUsage(() => project.value || undefined);

const name = (id: string | undefined) =>
  id === undefined ? 'Office' : (projects.data.value?.find(p => p.id === id)?.name ?? id);
const groups = computed(() =>
  [...(usage.data.value?.groups ?? [])].sort((a, b) => b.cost - a.cost || b.inputTokens - a.inputTokens)
);
const tiles = computed(() => {
  const t = usage.data.value?.totals;
  if (t === undefined) return [];
  return [
    { label: 'Cost', value: cost(t.cost) },
    { label: 'Tokens in', value: tokens(t.inputTokens) },
    { label: 'Tokens out', value: tokens(t.outputTokens) },
    { label: 'Cached', value: tokens(t.cachedTokens) },
    { label: 'Model calls', value: tokens(t.calls) },
    { label: 'Requests', value: tokens(t.requests) },
  ];
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Usage</h1>
        <p class="sub">What the office spent on models.</p>
      </div>
      <label class="row">
        <span class="label">Project</span>
        <select v-model="project" class="select">
          <option value="">All</option>
          <option v-for="p in projects.data.value ?? []" :key="p.id" :value="p.id">
            {{ p.name ?? p.id }}
          </option>
        </select>
      </label>
    </div>
    <ErrorNote :error="usage.error.value" />
    <div class="tiles">
      <div v-for="tile in tiles" :key="tile.label" class="panel tile">
        <span class="label">{{ tile.label }}</span>
        <span class="value mono">{{ tile.value }}</span>
      </div>
    </div>
    <section v-if="usage.data.value?.budget?.spent.length" class="panel stack">
      <h2>Budget</h2>
      <div v-for="spent in usage.data.value.budget.spent" :key="spent.scope + (spent.workerId ?? '')" class="stack budget">
        <div class="row">
          <span class="grow">{{ spent.scope }}<span v-if="spent.workerId" class="muted"> · {{ spent.workerId }}</span></span>
          <span class="mono">{{ tokens(spent.used) }} / {{ tokens(spent.limit) }}</span>
        </div>
        <div
          class="meter"
          :class="spent.used >= spent.limit ? 'tone-danger' : spent.used >= spent.limit * 0.8 ? 'tone-warn' : 'tone-ok'"
          role="meter"
          :aria-valuenow="spent.used"
          :aria-valuemax="spent.limit"
          aria-valuemin="0"
        >
          <span :style="{ width: `${Math.min(100, (spent.used / spent.limit) * 100)}%` }" />
        </div>
      </div>
    </section>
    <section class="panel">
      <h2>By model</h2>
      <p v-if="groups.length === 0" class="muted">No model calls yet.</p>
      <div v-else class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>Project</th>
              <th>Backend / model</th>
              <th class="num">Calls</th>
              <th class="num">In</th>
              <th class="num">Out</th>
              <th class="num">Cached</th>
              <th class="num">Cost</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(g, i) in groups" :key="i">
              <td>{{ name(g.projectId) }}</td>
              <td class="mono">{{ g.backend }} / {{ g.model }}</td>
              <td class="num">{{ tokens(g.calls) }}</td>
              <td class="num">{{ tokens(g.inputTokens) }}</td>
              <td class="num">{{ tokens(g.outputTokens) }}</td>
              <td class="num">{{ tokens(g.cachedTokens) }}</td>
              <td class="num">{{ cost(g.cost) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped>
.select { width: auto; min-width: 180px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: var(--space-3); }
.tile { display: grid; gap: 4px; }
.value { font-size: 22px; line-height: 28px; font-weight: 700; color: var(--accent-fg); }
.meter { height: 8px; border-radius: 4px; background: var(--sunken); border: 1px solid var(--border); overflow: hidden; }
.meter span { display: block; height: 100%; background: var(--c-fill); }
.budget { gap: 4px; }
</style>

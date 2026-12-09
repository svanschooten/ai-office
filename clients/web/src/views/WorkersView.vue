<script setup lang="ts">
import { computed, ref } from 'vue';
import { useProjects, useSnapshot, useStatus } from '@/api/queries';
import CeoCard from '@/components/CeoCard.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import WorkerCard from '@/components/WorkerCard.vue';
import { workerLook } from '@/lib/states';

const snapshot = useSnapshot();
const status = useStatus();
const projects = useProjects();
const showTerminated = ref(false);

const names = computed(
  () => new Map(projects.data.value?.map(p => [p.id, p.name]) ?? [])
);

/** Working first, then waiting, then the rest; by name within each. */
const ORDER = ['working', 'waiting', 'paused', 'idle', 'hired', 'terminated'];
const workers = computed(() =>
  [...(snapshot.data.value?.workers ?? [])]
    .filter(w => showTerminated.value || w.status !== 'terminated')
    .sort(
      (a, b) =>
        ORDER.indexOf(a.status ?? '') - ORDER.indexOf(b.status ?? '') ||
        a.name.localeCompare(b.name)
    )
);

const counts = computed(() => {
  const by = new Map<string, number>();
  for (const w of snapshot.data.value?.workers ?? []) {
    by.set(w.status ?? 'unknown', (by.get(w.status ?? 'unknown') ?? 0) + 1);
  }
  return ORDER.filter(s => by.has(s)).map(s => ({ state: s, count: by.get(s) ?? 0 }));
});
const terminated = computed(
  () => snapshot.data.value?.workers.filter(w => w.status === 'terminated').length ?? 0
);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Workers</h1>
        <p class="sub">The CEO and everyone the office has hired, and what they're doing.</p>
      </div>
      <label v-if="terminated" class="row muted">
        <input v-model="showTerminated" type="checkbox" /> Show terminated
        <span class="mono">({{ terminated }})</span>
      </label>
    </div>
    <div v-if="counts.length" class="row">
      <span
        v-for="{ state, count } in counts"
        :key="state"
        class="badge"
        :class="`tone-${workerLook(state).tone}`"
      >
        <component :is="workerLook(state).icon" aria-hidden="true" />
        {{ count }} {{ workerLook(state).label }}
      </span>
    </div>
    <ErrorNote :error="snapshot.error.value" />
    <ErrorNote :error="status.error.value" />
    <p v-if="snapshot.data.value && workers.length === 0" class="empty">
      No workers yet. The office hires them once you approve a project's team.
    </p>
    <div class="grid-cards">
      <CeoCard
        v-if="status.data.value"
        :ceo="status.data.value.ceo"
        :teams="status.data.value.managedTeamsCount"
      />
      <WorkerCard
        v-for="worker in workers"
        :key="worker.id"
        :worker="worker"
        :project-name="worker.projectId ? names.get(worker.projectId) : undefined"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/** Someone on a floor: their card, and what they have to do. */
import { computed } from 'vue';
import { useSnapshot, useStatus, useTasks } from '@/api/queries';
import CeoCard from '@/components/CeoCard.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import WorkerCard from '@/components/WorkerCard.vue';
import { TASK_COLUMNS } from '@/lib/states';
import type { Project, Task } from '@ai-office/contract';

const props = defineProps<{ id: string; project: Project | undefined }>();

const snapshot = useSnapshot();
const status = useStatus();
const worker = computed(() => snapshot.data.value?.workers.find(w => w.id === props.id));

const tasks = useTasks(
  () => props.project?.id ?? '',
  () => props.project !== undefined
);
/** What it is at first, then what comes next; finished work is in the boxes. */
const ORDER: readonly Task['status'][] = ['in_progress', 'blocked', 'review', 'ready', 'todo'];
const open = computed(() =>
  ORDER.flatMap(s => (tasks.data.value ?? []).filter(t => t.owner === props.id && t.status === s))
);
const column = (task: Task) => TASK_COLUMNS.find(c => c.status === task.status);
</script>

<template>
  <CeoCard v-if="id === 'ceo' && status.data.value" :ceo="status.data.value.ceo" :teams="status.data.value.managedTeamsCount" />
  <template v-else-if="worker">
    <WorkerCard :worker="worker" :project-name="project?.name" />
    <section v-if="project" class="stack">
      <h3 class="label">Its tasks</h3>
      <ErrorNote :error="tasks.error.value" />
      <p v-if="tasks.data.value && open.length === 0" class="muted">No open tasks.</p>
      <div v-for="task in open" :key="task.id" class="task">
        <span>{{ task.title }}</span>
        <span class="badge" :class="`tone-${column(task)?.tone}`">{{ column(task)?.label }}</span>
      </div>
    </section>
  </template>
</template>

<style scoped>
.task {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; padding: 6px 10px;
  border: 1px solid var(--border); border-radius: var(--radius); font-size: 13px; overflow-wrap: anywhere;
}
</style>

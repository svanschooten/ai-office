<script setup lang="ts">
import type { Task } from '@svanschooten/ai-office-contract';
import { computed } from 'vue';
import { LIST_CAP, useSnapshot, useTasks } from '@/api/queries';
import { TASK_COLUMNS } from '@/lib/states';
import ErrorNote from '../ErrorNote.vue';
import RelTime from '../RelTime.vue';
import TaskChecks from './TaskChecks.vue';

const props = defineProps<{ projectId: string }>();
const tasks = useTasks(() => props.projectId);
const snapshot = useSnapshot();

const names = computed(
  () => new Map(snapshot.data.value?.workers.map(w => [w.id, w.name]) ?? [])
);

const columns = computed(() =>
  TASK_COLUMNS.map(column => ({
    ...column,
    tasks: (tasks.data.value ?? [])
      .filter(t => t.status === column.status)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  }))
);
const cancelled = computed(
  () => tasks.data.value?.filter(t => t.status === 'cancelled').length ?? 0
);
const owner = (task: Task) =>
  task.owner === undefined ? undefined : (names.value.get(task.owner) ?? task.owner);
</script>

<template>
  <div class="stack">
    <ErrorNote :error="tasks.error.value" />
    <p v-if="tasks.data.value?.length === LIST_CAP" class="muted">
      Showing the first {{ LIST_CAP }} tasks; <code>ai-office task list</code> lists them all.
    </p>
    <p v-if="tasks.data.value?.length === 0" class="empty">
      No tasks yet. They appear once the team plans its work.
    </p>
    <div v-else class="board">
      <section v-for="column in columns" :key="column.status" class="col" :class="`tone-${column.tone}`">
        <h3 class="label col-head">
          {{ column.label }} <span class="mono">{{ column.tasks.length }}</span>
        </h3>
        <article
          v-for="task in column.tasks"
          :key="task.id"
          class="card"
          :class="{ blocked: task.status === 'blocked' }"
        >
          <span class="pin" aria-hidden="true" />
          <b>{{ task.title }}</b>
          <p v-if="task.note" class="muted task-note">{{ task.note }}</p>
          <TaskChecks v-if="task.checkRun" :run="task.checkRun" :project-id="projectId" />
          <div class="row meta">
            <span v-if="owner(task)" class="badge tone-ok">{{ owner(task) }}</span>
            <span v-if="task.workstream" class="muted">{{ task.workstream }}</span>
            <span class="grow" />
            <RelTime class="muted" :at="task.updatedAt" />
          </div>
        </article>
      </section>
    </div>
    <p v-if="cancelled" class="muted">{{ cancelled }} cancelled tasks are not shown.</p>
  </div>
</template>

<style scoped>
.board {
  display: grid; grid-template-columns: repeat(6, minmax(150px, 1fr)); gap: 8px; padding: 10px;
  border-radius: var(--radius); background: var(--sunken); border: 1px solid var(--border); overflow-x: auto;
}
[data-style='retro'] .board { background: var(--brown-fill); border: 6px solid color-mix(in srgb, var(--brown-fill) 70%, #000); }
.col { display: grid; gap: 6px; align-content: start; }
.col-head { padding: 2px 4px; display: flex; justify-content: space-between; }
[data-style='retro'] .col-head { color: var(--brown-on); }
.card {
  padding: 8px; border-radius: var(--radius); background: var(--surface); border: 1px solid var(--border);
  font-size: 12px; line-height: 16px; display: grid; gap: 6px;
}
.card b { font-size: 12px; overflow-wrap: anywhere; }
.card.blocked { border-color: var(--danger-fg); }
[data-style='cyber'] .card { border-left: 3px solid var(--c-fill); }
[data-style='retro'] .card { box-shadow: 1px 2px 0 rgb(0 0 0 / 0.25); }
.pin { display: none; }
[data-style='retro'] .pin {
  display: block; width: 10px; height: 10px; border-radius: 50%; background: var(--c-fill);
  justify-self: center; margin-top: -4px; box-shadow: 1px 1px 0 rgb(0 0 0 / 0.3);
}
.task-note { font-size: 11px; }
.meta { font-size: 11px; gap: 6px; }
</style>

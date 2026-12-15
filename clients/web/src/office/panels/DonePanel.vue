<script setup lang="ts">
/** The boxes: a project's finished tasks, the latest first. */
import { computed } from 'vue';
import { useSnapshot, useTasks } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';

const props = defineProps<{ projectId: string }>();

const tasks = useTasks(() => props.projectId);
const snapshot = useSnapshot();
const names = computed(() => new Map(snapshot.data.value?.workers.map(w => [w.id, w.name]) ?? []));
const done = computed(() =>
  (tasks.data.value ?? [])
    .filter(t => t.status === 'done')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
);
</script>

<template>
  <ErrorNote :error="tasks.error.value" />
  <p v-if="tasks.data.value && done.length === 0" class="empty">Nothing is finished yet.</p>
  <ul v-else class="done">
    <li v-for="task in done" :key="task.id">
      <b>{{ task.title }}</b>
      <span class="muted">
        <template v-if="task.owner">{{ names.get(task.owner) ?? task.owner }} · </template><RelTime :at="task.updatedAt" />
      </span>
      <p v-if="task.note" class="muted">{{ task.note }}</p>
    </li>
  </ul>
</template>

<style scoped>
.done { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
li { display: grid; gap: 2px; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius); overflow-wrap: anywhere; }
li > span, li > p { margin: 0; font-size: 12px; }
</style>

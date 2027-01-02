<script setup lang="ts">
/** The boxes: a project's finished tasks, the latest first, and its files. */
import type { Project } from '@svanschooten/ai-office-contract';
import { Files, ListChecks } from '@lucide/vue';
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { computed } from 'vue';
import { useSnapshot, useTasks } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import SentFiles from '@/components/files/SentFiles.vue';
import ProjectFiles from '@/components/project/ProjectFiles.vue';
import ProjectResult from '@/components/project/ProjectResult.vue';
import RelTime from '@/components/RelTime.vue';

const props = defineProps<{ project: Project }>();

const tasks = useTasks(() => props.project.id);
const snapshot = useSnapshot();
const names = computed(() => new Map(snapshot.data.value?.workers.map(w => [w.id, w.name]) ?? []));
const done = computed(() =>
  (tasks.data.value ?? [])
    .filter(t => t.status === 'done')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
);
</script>

<template>
  <ProjectResult :project="project" />
  <TabsRoot default-value="tasks">
    <TabsList class="tabs-list" aria-label="In the boxes">
      <TabsTrigger value="tasks" class="tab"><ListChecks aria-hidden="true" />Tasks</TabsTrigger>
      <TabsTrigger value="files" class="tab"><Files aria-hidden="true" />Files</TabsTrigger>
    </TabsList>
    <TabsContent value="tasks" class="tab-panel">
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
    </TabsContent>
    <TabsContent value="files" class="tab-panel stack-3">
      <SentFiles :key="project.id" :project-id="project.id" />
      <ProjectFiles :project-id="project.id" />
    </TabsContent>
  </TabsRoot>
</template>

<style scoped>
.done { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
li { display: grid; gap: 2px; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius); overflow-wrap: anywhere; }
li > span, li > p { margin: 0; font-size: 12px; }
</style>

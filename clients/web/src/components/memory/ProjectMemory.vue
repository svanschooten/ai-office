<script setup lang="ts">
/** Whether the workers of a project get what the office remembers of the user. */
import type { Project } from '@svanschooten/ai-office-contract';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';

const props = defineProps<{ project: Project }>();
const { busy, error, run } = useAction();
const use = (event: Event) => {
  const box = event.target as HTMLInputElement;
  const withoutMemory = !box.checked;
  return run(() => api.patchProjectsById(props.project.id, { withoutMemory }), [keys.projects, keys.project(props.project.id), keys.snapshot]).then(ok => {
    if (!ok) box.checked = withoutMemory;
  });
};
</script>

<template>
  <div v-if="project.status !== 'archived'" class="stack">
    <label class="row">
      <input type="checkbox" :checked="project.withoutMemory !== true" :disabled="busy || !may('approve')" @change="use" />
      <span>Use what the office remembers of me</span>
    </label>
    <ErrorNote :error="error" />
  </div>
</template>

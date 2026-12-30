<script setup lang="ts">
/** Which models may get the text of a project. The office pauses it when one at work may not. */
import type { Project } from '@svanschooten/ai-office-contract';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { TEXT_RULES, type TextRule } from '@/lib/text-rule';

const props = defineProps<{ project: Project }>();
const { busy, error, run } = useAction();
const choose = async (event: Event) => {
  const select = event.target as HTMLSelectElement;
  const { id, textRule: before = 'anywhere' } = props.project;
  const ok = await run(() => api.patchProjectsById(id, { textRule: select.value as TextRule }), [keys.projects, keys.project(id), keys.snapshot]);
  if (!ok) select.value = before;
};
</script>

<template>
  <div v-if="project.status !== 'archived'" class="stack">
    <label class="field">
      <span class="label">Which models may get its text</span>
      <select class="select" name="text-rule" :value="project.textRule ?? 'anywhere'" :disabled="busy || !may('approve')" @change="choose">
        <option v-for="r in TEXT_RULES" :key="r.value" :value="r.value">{{ r.label }}</option>
      </select>
      <span class="hint">
        Local models run on your computer or network; private ones are those marked so in Settings, Backends.
        If the model of somebody at work on it isn't allowed, the project is paused, and your inbox says what to do. The web and connections are apart, under From outside.
      </span>
    </label>
    <ErrorNote :error="error" />
  </div>
</template>

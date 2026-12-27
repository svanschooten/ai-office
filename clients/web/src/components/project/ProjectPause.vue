<script setup lang="ts">
/** Pauses a project, or lets it go on. Shows only while there is something to pause or resume. */
import type { Project } from '@svanschooten/ai-office-contract';
import { Pause, Play } from '@lucide/vue';
import { computed } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useAction } from '@/lib/action';
import { ENDED } from '@/lib/states';

const props = defineProps<{ project: Pick<Project, 'id' | 'status'>; small?: boolean }>();
/** What went wrong, for the page to show where it has room; null once it is tried again. */
const emit = defineEmits<{ failed: [error: unknown] }>();

const paused = computed(() => props.project.status === 'paused');
const canPause = computed(() => !['archived', 'draft', ...ENDED].includes(props.project.status));

const { busy, error, run } = useAction();
async function change() {
  const { id } = props.project;
  emit('failed', null);
  await run(() => (paused.value ? api.postProjectsByIdResume(id) : api.postProjectsByIdPause(id)), [
    keys.project(id),
    keys.projects,
    keys.snapshot,
  ]);
  emit('failed', error.value);
}
</script>

<template>
  <button v-if="may('approve') && canPause" type="button" class="button" :class="{ small }" :disabled="busy" @click="change">
    <component :is="paused ? Play : Pause" aria-hidden="true" />{{ paused ? 'Resume' : 'Pause' }}
  </button>
</template>

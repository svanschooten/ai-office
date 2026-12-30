<script setup lang="ts">
/** Accepts the result of a completed project, or asks for a change in it. Shows only for such a project. */
import type { Project } from '@svanschooten/ai-office-contract';
import { Check, PackageCheck, PackageOpen, PenLine } from '@lucide/vue';
import { ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import SettingsDialog from '@/components/settings/SettingsDialog.vue';
import { useAction } from '@/lib/action';
import ChangeForm from './ChangeForm.vue';
import JobAnswer from './JobAnswer.vue';

const props = defineProps<{ project: Pick<Project, 'id' | 'name' | 'kind' | 'status' | 'acceptedAt'> }>();

const open = ref(false);
const text = ref('');
// What is typed is for one project, also when a page goes on to show another
watch(
  () => props.project.id,
  () => {
    open.value = false;
    text.value = '';
  }
);
const { busy, error, run } = useAction();
const accept = () => {
  const { id } = props.project;
  return run(() => api.postProjectsByIdAccept(id), [keys.project(id), keys.projects, keys.snapshot, keys.inbox]);
};
</script>

<template>
  <div v-if="project.status === 'completed'" class="result">
    <JobAnswer v-if="project.kind === 'job'" :project-id="project.id" />
    <p>
      <component :is="project.acceptedAt ? PackageCheck : PackageOpen" aria-hidden="true" />
      <span v-if="project.acceptedAt">You accepted the result <RelTime :at="project.acceptedAt" />.</span>
      <span v-else>It is completed. Is the result as you want it?</span>
    </p>
    <div v-if="may('approve')" class="row">
      <button v-if="!project.acceptedAt" type="button" class="button small ok" :disabled="busy" @click="accept"><Check aria-hidden="true" />Accept</button>
      <button type="button" class="button small" @click="open = true"><PenLine aria-hidden="true" />Ask for a change</button>
    </div>
    <ErrorNote :error="error" />
    <SettingsDialog
      v-model:open="open"
      :title="`Ask for a change in ${project.name ?? project.id}`"
      :description="`${project.kind === 'job' ? 'The job goes on at once' : 'The project goes on at once, with the same team and without a new plan to approve'}. It is completed again when the change is made.`"
    >
      <ChangeForm v-model:text="text" :project="project" @asked="open = false" @cancel="open = false" />
    </SettingsDialog>
  </div>
</template>

<style scoped>
.result { display: grid; gap: var(--space-2); }
.result > p { display: flex; align-items: center; gap: 6px; margin: 0; }
.result > p svg { width: 16px; height: 16px; flex: none; }
</style>

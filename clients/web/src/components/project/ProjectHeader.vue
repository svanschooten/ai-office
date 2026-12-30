<script setup lang="ts">
/** Which project this is and how it stands, with what can be done to all of it. */
import type { Project } from '@svanschooten/ai-office-contract';
import { Archive, FolderOpen, Pause } from '@lucide/vue';
import { ref } from 'vue';
import { api, may } from '@/api/client';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import JobBadge from '@/components/JobBadge.vue';
import StateBadge from '@/components/StateBadge.vue';
import CancelProject from '@/components/project/CancelProject.vue';
import MoveProject from '@/components/project/MoveProject.vue';
import ProjectPause from '@/components/project/ProjectPause.vue';
import { ENDED, pausedBecause, projectLook } from '@/lib/states';

const props = defineProps<{ project: Project }>();

const pauseError = ref<unknown>(null);
const archive = () => api.postProjectsByIdArchive(props.project.id);
</script>

<template>
  <div class="page-head">
    <div class="grow">
      <h1>{{ project.name ?? 'Unnamed project' }} <JobBadge v-if="project.kind === 'job'" /></h1>
      <p class="sub row">
        <span class="mono">{{ project.id }}</span>
        <FolderOpen aria-hidden="true" class="inline-icon" />
        <span class="mono">{{ project.rootDirectory }}</span>
      </p>
    </div>
    <StateBadge :look="projectLook(project.status)" :state="project.status" solid />
    <ProjectPause :project="project" @failed="pauseError = $event" />
    <MoveProject :project="project" />
    <ActionDialog
      v-if="may('approve') && ENDED.includes(project.status)"
      label="Archive"
      :title="`Archive ${project.name ?? project.id}?`"
      :description="`Its ${project.kind === 'job' ? 'worker' : 'team'} is let go and it leaves the list. Its files stay where they are.`"
      variant="danger"
      :action="archive"
    >
      <template #icon><Archive aria-hidden="true" /></template>
    </ActionDialog>
    <CancelProject :project="project" />
  </div>
  <ErrorNote :error="pauseError" />
  <div v-if="pausedBecause(project)" class="note tone-paused">
    <Pause aria-hidden="true" />
    <span>Paused because {{ pausedBecause(project) }}.</span>
  </div>
</template>

<style scoped>
.inline-icon { width: 14px; height: 14px; }
.sub.row { gap: 6px; font-size: 12px; }
</style>

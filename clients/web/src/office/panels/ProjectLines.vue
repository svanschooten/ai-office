<script setup lang="ts">
/** A line per project, which folds out. */
import type { Project } from '@svanschooten/ai-office-contract';
import { projectName } from '../model';
import FoldLines from './FoldLines.vue';

defineProps<{ projects: readonly Project[] }>();
/** The open one's id. */
const chosen = defineModel<string | undefined>({ required: true });
</script>

<template>
  <FoldLines v-model="chosen" :lines="projects.map(p => ({ id: p.id, title: projectName(p) }))">
    <template #line="{ at }"><slot name="line" :project="projects[at]!" /></template>
    <template #default="{ at }"><slot :project="projects[at]!" /></template>
  </FoldLines>
</template>

<script setup lang="ts">
/** A plaque per completed project, the latest first. An archived one has none: its floor is gone too. */
import type { Project } from '@svanschooten/ai-office-contract';
import RelTime from '@/components/RelTime.vue';
import { projectFloorId, projectName } from '../model';
import ProjectLink from './ProjectLink.vue';

defineProps<{ projects: readonly Project[] }>();
const emit = defineEmits<{ go: [floor: string] }>();
</script>

<template>
  <p v-if="projects.length === 0" class="empty">No project is completed yet.</p>
  <article v-for="project in projects" v-else :key="project.id" class="plaque">
    <h3>{{ projectName(project) }}</h3>
    <p>{{ project.description }}</p>
    <div class="row muted">
      <span class="grow">Last changed <RelTime :at="project.updatedAt" /></span>
      <button type="button" class="button small" @click="emit('go', projectFloorId(project.id))">To its floor</button>
      <ProjectLink :id="project.id" />
    </div>
  </article>
</template>

<style scoped>
.plaque { display: grid; gap: 6px; padding: 10px 12px; border: 1px solid var(--border-strong); border-radius: var(--radius); overflow-wrap: anywhere; }
.plaque > p { margin: 0; font-size: 13px; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
</style>

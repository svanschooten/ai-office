<script setup lang="ts">
/** The delivery table: what the completed projects made, those not accepted yet first. */
import type { Project } from '@svanschooten/ai-office-contract';
import { Package } from '@lucide/vue';
import ProjectResult from '@/components/project/ProjectResult.vue';
import { projectFloorId, projectName } from '../model';
import type { Target } from '../things';
import ProjectLink from './ProjectLink.vue';

defineProps<{ projects: readonly Project[] }>();
const emit = defineEmits<{ goto: [target: Target] }>();
</script>

<template>
  <p v-if="projects.length === 0" class="empty">The table is empty. A project that is completed is put here for you.</p>
  <article v-for="project in projects" v-else :key="project.id" class="delivery" :class="{ accepted: project.acceptedAt }">
    <h3>{{ projectName(project) }}</h3>
    <p class="brief">{{ project.description }}</p>
    <ProjectResult :project="project" />
    <div class="row">
      <button type="button" class="button small" @click="emit('goto', { floor: projectFloorId(project.id), thing: 'boxes' })">
        <Package aria-hidden="true" />What it made
      </button>
      <ProjectLink :id="project.id" />
    </div>
  </article>
</template>

<style scoped>
.delivery { display: grid; gap: var(--space-2); padding: 10px 12px; border: 1px solid var(--border-strong); border-radius: var(--radius); overflow-wrap: anywhere; }
.accepted { border-color: var(--border); }
.brief { margin: 0; font-size: 13px; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
</style>

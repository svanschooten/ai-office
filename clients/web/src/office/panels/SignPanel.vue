<script setup lang="ts">
/** The sign on a project's floor: whether it goes on, what it may spend, whether it uses the memory, and which models may get its text. */
import type { Project } from '@svanschooten/ai-office-contract';
import { Pause } from '@lucide/vue';
import { ref, watch } from 'vue';
import { useUsage } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import ProjectMemory from '@/components/memory/ProjectMemory.vue';
import ProjectOutside from '@/components/outside/ProjectOutside.vue';
import ProjectTextRule from '@/components/outside/ProjectTextRule.vue';
import ProjectPause from '@/components/project/ProjectPause.vue';
import ProjectSpend from '@/components/project/ProjectSpend.vue';
import StateBadge from '@/components/StateBadge.vue';
import { pausedBecause, projectLook } from '@/lib/states';
import { personById, type Building } from '../model';
import ProjectLink from './ProjectLink.vue';

const props = defineProps<{ building: Building; project: Project }>();

const usage = useUsage(() => props.project.id);
const nameOf = (worker: string) => personById(props.building, worker)?.person.name;
const error = ref<unknown>(null);
// Paused or resumed after all, here or elsewhere
watch(() => props.project.status, () => (error.value = null));
</script>

<template>
  <div class="row">
    <StateBadge :look="projectLook(project.status)" :state="project.status" />
    <span class="grow" />
    <ProjectPause :project="project" small @failed="error = $event" />
  </div>
  <div v-if="pausedBecause(project)" class="note tone-paused">
    <Pause aria-hidden="true" />
    <span>Paused because {{ pausedBecause(project) }}.<template v-if="project.pauseReason === 'budget'"> Raise the limit, then resume it.</template></span>
  </div>
  <ErrorNote :error="error ?? usage.error.value" />
  <ProjectSpend :project="project" :usage="usage.data.value" :name-of="nameOf" />
  <ProjectMemory :project="project" />
  <ProjectTextRule :key="project.id" :project="project" />
  <template v-if="project.status !== 'archived'">
    <h3>From outside</h3>
    <ProjectOutside :project="project" />
  </template>
  <div class="row">
    <ProjectLink :id="project.id" />
  </div>
</template>

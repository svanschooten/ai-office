<script setup lang="ts">
/** The boxes of the archive: a project each, the last one archived first. */
import type { Project } from '@ai-office/contract';
import { ArrowRight } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { useTasks, useUsages } from '@/api/queries';
import { cost, dateTime, tokens } from '@/lib/format';
import RelTime from '@/components/RelTime.vue';
import { workOf } from '../model';
import ProjectLines from './ProjectLines.vue';

const props = defineProps<{ projects: readonly Project[]; /** The project whose box was clicked. */ first?: string | undefined }>();

const chosen = ref(props.first);
watch(() => props.first, id => (chosen.value = id));
const open = computed(() => props.projects.find(p => p.id === chosen.value));

/** Asked for only for the one that is open. */
const usages = useUsages(() => (open.value === undefined ? [] : [open.value.id]));
const tasks = useTasks(
  () => open.value?.id ?? '',
  () => open.value !== undefined
);
const facts = computed(() => {
  const project = open.value;
  if (project === undefined) return [];
  const totals = usages.value.get(project.id)?.totals;
  const all = tasks.data.value;
  return [
    ['Started', dateTime(project.createdAt)],
    ['Tasks done', all === undefined ? '…' : `${workOf(all).done} of ${all.length}`],
    ['Cost', totals === undefined ? '…' : cost(totals.cost)],
    ['Tokens', totals === undefined ? '…' : tokens(totals.inputTokens + totals.outputTokens)],
  ];
});
</script>

<template>
  <p v-if="projects.length === 0" class="empty">Nothing is archived yet. A project that has ended can be, on its page.</p>
  <ProjectLines v-else v-model="chosen" :projects="projects">
    <template #line="{ project }"><span class="muted when">Archived <RelTime :at="project.updatedAt" /></span></template>
    <template #default="{ project }">
      <p class="description">{{ project.description }}</p>
      <dl class="facts">
        <div v-for="[label, value] in facts" :key="label"><dt class="label">{{ label }}</dt><dd class="mono">{{ value }}</dd></div>
      </dl>
      <div class="row">
        <RouterLink :to="`/projects/${project.id}`" class="button small">Project page<ArrowRight aria-hidden="true" /></RouterLink>
      </div>
    </template>
  </ProjectLines>
</template>

<style scoped>
.when { margin-left: auto; white-space: nowrap; }
.description { margin: 0; max-height: 12em; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: var(--space-3); margin: 0; }
.facts dd { margin: 0; }
</style>

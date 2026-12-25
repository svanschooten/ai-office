<script setup lang="ts">
/** The boxes of the archive: a project each, the last one archived first. */
import type { Project } from '@ai-office/contract';
import { ArrowRight } from '@lucide/vue';
import { computed, nextTick, ref, watch } from 'vue';
import { useTasks, useUsages } from '@/api/queries';
import { cost, dateTime, tokens } from '@/lib/format';
import RelTime from '@/components/RelTime.vue';
import { projectName, workOf } from '../model';

const props = defineProps<{ projects: readonly Project[]; /** The project whose box was clicked. */ first?: string | undefined }>();

const list = ref<HTMLElement | null>(null);
const chosen = ref(props.first);
watch(
  () => props.first,
  async id => {
    chosen.value = id;
    await nextTick();
    // One of many: it may be further down
    list.value?.querySelector('[aria-expanded="true"]')?.scrollIntoView?.({ block: 'nearest' });
  },
  { immediate: true }
);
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
  <ul v-else ref="list" class="lines">
    <li v-for="project in projects" :key="project.id">
      <button type="button" class="line" :aria-expanded="chosen === project.id" @click="chosen = chosen === project.id ? undefined : project.id">
        <b>{{ projectName(project) }}</b>
        <span class="muted when">Archived <RelTime :at="project.updatedAt" /></span>
      </button>
      <div v-if="open?.id === project.id" class="open stack-3">
        <p class="description">{{ project.description }}</p>
        <dl class="facts">
          <div v-for="[label, value] in facts" :key="label"><dt class="label">{{ label }}</dt><dd class="mono">{{ value }}</dd></div>
        </dl>
        <div class="row">
          <RouterLink :to="`/projects/${project.id}`" class="button small">Project page<ArrowRight aria-hidden="true" /></RouterLink>
        </div>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.lines { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.line {
  width: 100%; display: flex; align-items: center; gap: 10px; padding: 7px 10px; cursor: pointer; text-align: left;
  background: none; color: var(--text); border: 1px solid var(--border); border-radius: var(--radius); font: 400 13px/18px var(--font-ui);
}
.line:hover { border-color: var(--border-strong); }
.line[aria-expanded='true'] { border-color: var(--accent-fg); }
.line b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.when { margin-left: auto; white-space: nowrap; }
.open { padding: var(--space-3); }
.description { margin: 0; max-height: 12em; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: var(--space-3); margin: 0; }
.facts dd { margin: 0; }
</style>

<script setup lang="ts">
/** A line per project, of which one is open: the one whose thing in the room was clicked, or that is clicked here. */
import type { Project } from '@ai-office/contract';
import { nextTick, ref, watch } from 'vue';
import { projectName } from '../model';

defineProps<{ projects: readonly Project[] }>();
/** The open one's id. */
const chosen = defineModel<string | undefined>({ required: true });

const list = ref<HTMLElement | null>(null);
watch(
  chosen,
  async () => {
    await nextTick();
    // One of many: it may be further down
    list.value?.querySelector('[aria-expanded="true"]')?.scrollIntoView?.({ block: 'nearest' });
  },
  { immediate: true }
);
</script>

<template>
  <ul ref="list" class="lines">
    <li v-for="project in projects" :key="project.id">
      <button type="button" class="line" :aria-expanded="chosen === project.id" @click="chosen = chosen === project.id ? undefined : project.id">
        <b>{{ projectName(project) }}</b>
        <slot name="line" :project="project" />
      </button>
      <div v-if="chosen === project.id" class="open stack-3"><slot :project="project" /></div>
    </li>
  </ul>
</template>

<style scoped>
.lines { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.lines > li { min-width: 0; }
.line {
  width: 100%; display: flex; align-items: center; gap: 10px; padding: 7px 10px; cursor: pointer; text-align: left;
  background: none; color: var(--text); border: 1px solid var(--border); border-radius: var(--radius); font: 400 13px/18px var(--font-ui);
}
.line:hover { border-color: var(--border-strong); }
.line[aria-expanded='true'] { border-color: var(--accent-fg); }
.line b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.open { padding: var(--space-3); }
</style>

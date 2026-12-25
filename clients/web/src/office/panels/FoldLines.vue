<script setup lang="ts">
/** A line per thing, of which one is open: the one that was clicked in the room, or that is clicked here. */
import { nextTick, ref, watch } from 'vue';

defineProps<{ lines: ReadonlyArray<{ id: string; title: string }> }>();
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
    <li v-for="({ id, title }, at) in lines" :key="id">
      <button type="button" class="line" :aria-expanded="chosen === id" @click="chosen = chosen === id ? undefined : id">
        <b>{{ title }}</b>
        <slot name="line" :at="at" />
      </button>
      <div v-if="chosen === id" class="open stack-3"><slot :at="at" /></div>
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

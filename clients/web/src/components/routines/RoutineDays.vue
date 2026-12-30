<script setup lang="ts">
/** The runs of the coming two weeks, a cell per day. */
import type { Routine } from '@svanschooten/ai-office-contract';
import { computed } from 'vue';
import { now } from '@/lib/format';
import { comingUp } from '@/lib/routines';

const props = defineProps<{ routines: readonly Routine[] }>();
/** What fits in a cell. */
const MOST = 4;
const days = computed(() => comingUp(props.routines, new Date(now.value)));
const label = (date: Date) => date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
</script>

<template>
  <ol class="days" aria-label="The coming two weeks">
    <li v-for="({ date, runs }, i) in days" :key="date.getTime()" :class="{ today: i === 0, free: runs.length === 0 }">
      <h3>{{ i === 0 ? 'Today' : label(date) }}</h3>
      <p v-for="{ time, routine } in runs.slice(0, MOST)" :key="routine.id + time" :title="`${time} ${routine.name}`"><span class="mono">{{ time }}</span> {{ routine.name }}</p>
      <p v-if="runs.length > MOST" class="muted">and {{ runs.length - MOST }} more</p>
      <span v-if="runs.length === 0" class="sr-only">Nothing</span>
    </li>
  </ol>
</template>

<style scoped>
.days { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
li { min-height: 64px; padding: 4px 6px; border: 1px solid var(--border); border-radius: var(--radius); }
.today { border-color: var(--accent-fg); }
h3 { font-size: 11px; color: var(--text-muted); }
.today h3 { color: var(--accent-fg); }
p { margin: 2px 0 0; font-size: 11px; line-height: 15px; overflow: hidden; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; }
@media (max-width: 720px) {
  .days { grid-template-columns: 1fr; }
  li { min-height: 0; }
  .free:not(.today) { display: none; }
  .days .free .sr-only { position: static; width: auto; height: auto; clip-path: none; margin: 0; font-size: 11px; color: var(--text-muted); }
}
</style>

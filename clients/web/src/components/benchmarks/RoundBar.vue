<script setup lang="ts">
/** One value as a bar, with a mark for each round where the rounds differ. */
import { computed } from 'vue';
import type { Measure } from '@/lib/benchmarks';

const props = defineProps<{ measure: Measure; /** What the whole width stands for. */ scale: number }>();
const at = (value: number) => `${Math.min(1, value / props.scale) * 100}%`;
const known = computed(() => props.measure.value !== undefined);
</script>

<template>
  <div class="round-bar">
    <div class="track" aria-hidden="true">
      <i v-if="known" class="fill" :style="{ width: at(measure.value!) }" />
      <i v-for="(round, i) in measure.rounds" :key="i" class="mark" :style="{ left: at(round) }" />
    </div>
    <span :class="{ muted: !known }">{{ measure.label }}</span>
  </div>
</template>

<style scoped>
.round-bar { display: grid; grid-template-columns: minmax(40px, 1fr) 66px; gap: 8px; align-items: center; min-height: 28px; }
.track { position: relative; height: 14px; border-left: 1px solid var(--border-strong); }
.fill { position: absolute; inset: 0 auto 0 0; background: var(--kind); border-radius: 0 4px 4px 0; }
/* Each on its own ground, so that it shows on the bar as well as beside it */
.mark { position: absolute; top: -4px; bottom: -4px; width: 2px; margin-left: -1px; background: var(--text); box-shadow: 0 0 0 1px var(--surface); }
span { font-family: var(--font-mono); font-size: var(--size-code); white-space: nowrap; }
</style>

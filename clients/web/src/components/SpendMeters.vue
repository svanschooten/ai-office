<script setup lang="ts">
/** A bar for each limit: how much of it is used. */
import { amount, levelOf, shareOf, TONES, type Spend } from '@/lib/budget';

defineProps<{ spent: readonly Spend[]; /** A worker's name, if it is known. */ nameOf?: (worker: string) => string | undefined }>();
</script>

<template>
  <div v-for="s in spent" :key="s.scope + (s.workerId ?? '')" class="stack limit">
    <div class="row">
      <span class="grow">{{ s.scope }}<span v-if="s.workerId" class="muted"> · {{ nameOf?.(s.workerId) ?? s.workerId }}</span></span>
      <span class="mono">{{ amount(s.scope, s.used) }} / {{ amount(s.scope, s.limit) }}</span>
    </div>
    <div
      class="meter"
      :class="`tone-${TONES[levelOf(s)]}`"
      role="meter"
      :aria-label="s.scope"
      :aria-valuenow="s.used"
      :aria-valuemax="s.limit"
      aria-valuemin="0"
    >
      <span :style="{ width: `${Math.min(100, shareOf(s) * 100)}%` }" />
    </div>
  </div>
</template>

<style scoped>
.meter { height: 8px; border-radius: 4px; background: var(--sunken); border: 1px solid var(--border); overflow: hidden; }
.meter span { display: block; height: 100%; background: var(--c-fill); }
.limit { gap: 4px; }
</style>

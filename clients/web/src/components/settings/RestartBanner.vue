<script setup lang="ts">
/** While the office restarts: it stops answering for a moment. */
import { RotateCw } from '@lucide/vue';
import { live } from '@/api/live';
</script>

<template>
  <div v-if="live.restarting" class="restarting note tone-info" role="status">
    <RotateCw aria-hidden="true" class="spin" />
    <span>
      {{
        live.restarting === 'quiet'
          ? 'The office restarts once the running turns are done. No new turns start meanwhile.'
          : 'The office is restarting. It is back in a moment.'
      }}
    </span>
  </div>
</template>

<style scoped>
.restarting { margin: var(--space-3) var(--space-5) 0; }
@media (prefers-reduced-motion: no-preference) {
  .spin { animation: spin 1.4s linear infinite; }
}
@keyframes spin { to { transform: rotate(360deg); } }
</style>

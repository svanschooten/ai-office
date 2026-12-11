<script setup lang="ts">
/**
 * While the office restarts: it stops answering for a moment. A restart
 * that waits for turns can be called off from here.
 */
import { RotateCw, X } from '@lucide/vue';
import { api, may } from '@/api/client';
import { live, restartAsked } from '@/api/live';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';

const { busy, error, run } = useAction();

async function callOff() {
  const ok = await run(() => api.deleteOfficeRestart());
  // Its event says so too; this is sooner
  if (ok) restartAsked(undefined);
}
</script>

<template>
  <div v-if="live.restarting" class="restarting note tone-info row" role="status">
    <RotateCw aria-hidden="true" class="spin" />
    <span class="grow">
      {{
        live.restarting === 'quiet'
          ? 'The office restarts once the running turns are done. No new turns start meanwhile.'
          : 'The office is restarting. It is back in a moment.'
      }}
    </span>
    <button
      v-if="live.restarting === 'quiet' && may('admin')"
      class="button small ghost"
      type="button"
      :disabled="busy"
      @click="callOff"
    >
      <X aria-hidden="true" />Call it off
    </button>
  </div>
  <ErrorNote v-if="live.restarting" :error="error" class="restarting" />
</template>

<style scoped>
.restarting { margin: var(--space-3) var(--space-5) 0; }
@media (prefers-reduced-motion: no-preference) {
  .spin { animation: spin 1.4s linear infinite; }
}
@keyframes spin { to { transform: rotate(360deg); } }
</style>

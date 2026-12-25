<script setup lang="ts">
/** Restarts the office, once it is idle or at once. A restart that waits is called off in the banner. */
import { api } from '@/api/client';
import { live, restartAsked } from '@/api/live';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';

const { busy, error, run } = useAction();
function restart(when: 'quiet' | 'now') {
  void run(async () => {
    await api.postOfficeRestart({ when });
    restartAsked(when);
  });
}
</script>

<template>
  <template v-if="!live.restarting">
    <ErrorNote :error="error" />
    <button class="button small" type="button" :disabled="busy" @click="restart('quiet')">Restart when idle</button>
    <button class="button small danger" type="button" :disabled="busy" @click="restart('now')">Restart now</button>
  </template>
  <span v-else class="muted">Restarting…</span>
</template>

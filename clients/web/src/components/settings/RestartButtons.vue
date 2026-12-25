<script setup lang="ts">
/**
 * Restarts the office, once it is idle or at once; at once it asks first, as
 * that breaks work off. A restart that waits is called off in the banner.
 */
import { api } from '@/api/client';
import { live, restartAsked } from '@/api/live';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';

const { busy, error, run } = useAction();
async function restart(when: 'quiet' | 'now') {
  await api.postOfficeRestart({ when });
  restartAsked(when);
}
</script>

<template>
  <template v-if="!live.restarting">
    <ErrorNote :error="error" />
    <button class="button small" type="button" :disabled="busy" @click="run(() => restart('quiet'))">Restart when idle</button>
    <ActionDialog
      label="Restart now"
      title="Restart the office now?"
      description="Running turns get a moment to finish, then they are broken off."
      variant="danger"
      small
      :disabled="busy"
      :action="() => restart('now')"
    />
  </template>
  <span v-else class="muted">Restarting…</span>
</template>

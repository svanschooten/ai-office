<script setup lang="ts">
/**
 * New server settings are on trial: whoever reads this got through with
 * them, so it can say so. Without that, the old ones come back.
 */
import { Check, Undo2 } from '@lucide/vue';
import { computed, onUnmounted, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { live, restartAsked } from '@/api/live';
import { useSettings } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';

const settings = useSettings(() => may('admin'));
const { busy, error, run } = useAction();

const now = ref(Date.now());
const tick = setInterval(() => (now.value = Date.now()), 1000);
onUnmounted(() => clearInterval(tick));
const until = computed(() => settings.data.value?.view.serverTrial?.until);
// The clocks may differ, so what shows the banner is the trial, not the time
const left = computed(() =>
  Math.min(120, Math.max(0, Math.ceil((Date.parse(until.value ?? '') - now.value) / 1000)))
);
const clock = computed(
  () => `${Math.floor(left.value / 60)}:${String(left.value % 60).padStart(2, '0')}`
);

async function undo() {
  const ok = await run(() => api.postSettingsServerUndo());
  if (ok) restartAsked('now');
}
</script>

<template>
  <div v-if="until !== undefined && !live.restarting" class="trial note tone-warn row" role="alert">
    <span class="grow">
      <b>The office runs with your new server settings.</b> Keep them if they
      work. Otherwise the previous ones come back in
      <span class="mono" aria-hidden="true">{{ clock }}</span><span class="sr-only">two minutes at most</span>.
    </span>
    <button class="button small ghost" type="button" :disabled="busy" @click="undo">
      <Undo2 aria-hidden="true" />Undo now
    </button>
    <button
      class="button small primary"
      type="button"
      :disabled="busy"
      @click="run(() => api.postSettingsServerKeep(), [keys.settings])"
    >
      <Check aria-hidden="true" />Keep
    </button>
  </div>
  <ErrorNote :error="error" class="trial" />
</template>

<style scoped>
.trial { margin: var(--space-3) var(--space-5) 0; }
.trial .button :deep(svg) { color: inherit; }
</style>

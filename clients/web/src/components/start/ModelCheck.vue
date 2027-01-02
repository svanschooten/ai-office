<script setup lang="ts">
/** Whether the CEO's model answers, as `ai-office office doctor` tells, and connecting another. */
import { CircleCheck, CircleX, PlugZap, TriangleAlert } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { describeError } from '@/api/client';
import { useCeoModel, useModels } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import ConnectProvider from '@/components/settings/ConnectProvider.vue';
import type { StepState } from '@/lib/first-run';

const state = defineModel<StepState>('state');

const ceo = useCeoModel();
// Empty until a model is connected
const backend = computed(() => ceo.data.value?.ceo.backend || undefined);
const none = computed(() => ceo.data.value?.ceo.backend === '');
const model = computed(() => ceo.data.value?.ceo.model);
const models = useModels(backend);
const connecting = ref(false);
// The same backend may answer now, with another key or address
watch(connecting, open => {
  if (!open && backend.value !== undefined) void models.refetch();
});

/** Ollama lists `llama3` as `llama3:latest`. */
const offered = computed(
  () => models.data.value?.some(m => m.id === model.value || m.id === `${model.value}:latest`) ?? false
);
watch(
  none,
  empty => {
    if (empty) state.value = 'look';
  },
  { immediate: true }
);
watch(
  [models.isFetching, models.error, offered, () => models.data.value],
  () => {
    if (models.isFetching.value) state.value = undefined;
    else if (models.error.value) state.value = 'look';
    else if (models.data.value) state.value = offered.value ? 'ok' : 'look';
  },
  { immediate: true }
);
</script>

<template>
  <div class="stack-3">
    <p class="muted">
      The CEO, and everyone it hires whose position names no other, thinks with this model. A hosted provider bills you
      for what the office uses; a local server runs the model on your own hardware.
    </p>
    <ErrorNote :error="ceo.error.value" />
    <p v-if="none" class="note tone-warn">
      <TriangleAlert aria-hidden="true" />
      <span>No model is connected yet. Connect a provider, then the CEO and the teams can work.</span>
    </p>
    <template v-else-if="ceo.data.value">
      <p v-if="models.isFetching.value" class="muted" role="status">Asking {{ backend }} for its models…</p>
      <div v-else-if="models.error.value" class="note tone-danger">
        <CircleX aria-hidden="true" />
        <span>
          The CEO is set to <code>{{ model }}</code> on {{ backend }}, which does not answer:
          {{ describeError(models.error.value) }}
        </span>
      </div>
      <div v-else-if="offered" class="note tone-ok">
        <CircleCheck aria-hidden="true" />
        <span>{{ backend }} answers and has <code>{{ model }}</code>, the CEO's model.</span>
      </div>
      <div v-else-if="models.data.value" class="note tone-warn">
        <TriangleAlert aria-hidden="true" />
        <span>
          {{ backend }} answers, but does not offer <code>{{ model }}</code>, the CEO's model. Load it there, or connect
          again and choose another.
        </span>
      </div>
    </template>
    <div class="row">
      <button type="button" class="button" :class="{ primary: state === 'look' }" @click="connecting = true">
        <PlugZap aria-hidden="true" />Connect a provider
      </button>
      <button type="button" class="button ghost" :disabled="models.isFetching.value || !backend" @click="models.refetch()">
        Test again
      </button>
    </div>
    <ConnectProvider v-model:open="connecting" />
  </div>
</template>

<style scoped>
.note { overflow-wrap: anywhere; }
</style>

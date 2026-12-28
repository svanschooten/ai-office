<script setup lang="ts">
/** Whether workers can run code, and in what, as `ai-office office doctor` tells. */
import { CircleCheck, TriangleAlert } from '@lucide/vue';
import { computed, watch } from 'vue';
import { useExecution } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import type { StepState } from '@/lib/first-run';

const state = defineModel<StepState>('state');
const execution = useExecution();
const fine = computed(() => execution.data.value?.available === true && execution.data.value.reason === undefined);
watch(
  () => execution.data.value,
  found => (state.value = found === undefined ? undefined : fine.value ? 'ok' : 'look'),
  { immediate: true }
);
</script>

<template>
  <div class="stack-3">
    <p class="muted">Workers run code, such as tests, only in a sandbox, apart from the rest of your machine.</p>
    <ErrorNote :error="execution.error.value" />
    <p v-if="execution.isFetching.value" class="muted" role="status">Looking for a sandbox…</p>
    <template v-else-if="execution.data.value">
      <div v-if="execution.data.value.available" class="note" :class="fine ? 'tone-ok' : 'tone-warn'">
        <component :is="fine ? CircleCheck : TriangleAlert" aria-hidden="true" />
        <span>
          Code runs in {{ execution.data.value.runner }} {{ execution.data.value.version }}.
          {{ execution.data.value.reason }}
        </span>
      </div>
      <template v-else>
        <div class="note tone-warn">
          <TriangleAlert aria-hidden="true" />
          <span>No sandbox: {{ execution.data.value.reason ?? 'none was found' }}</span>
        </div>
        <p class="muted">
          Workers can still write and read files, but run nothing.
          <template v-if="execution.data.value.configured !== 'disabled'">
            Install or start Docker or Podman on the office's machine, then check again: the office looks for it at most
            every 30 seconds.
          </template>
        </p>
      </template>
    </template>
    <div>
      <button type="button" class="button ghost" :disabled="execution.isFetching.value" @click="execution.refetch()">
        Check again
      </button>
    </div>
  </div>
</template>

<style scoped>
.note { overflow-wrap: anywhere; }
</style>

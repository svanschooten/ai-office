<script setup lang="ts">
/** Choose what a worker runs on, from its next turn on. For an `admin` only. */
import type { SnapshotWorker } from '@svanschooten/ai-office-contract';
import { Cpu } from '@lucide/vue';
import { computed, ref, useId, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useAction } from '@/lib/action';
import BackendSelect from './BackendSelect.vue';
import ErrorNote from './ErrorNote.vue';
import ModelSelect from './ModelSelect.vue';
import SettingsDialog from './settings/SettingsDialog.vue';

const props = defineProps<{ worker: SnapshotWorker }>();
const emit = defineEmits<{ moved: [message: string] }>();

const id = useId();
const open = ref(false);
const backend = ref<string | undefined>('');
const model = ref<string | undefined>('');
const { busy, error, run } = useAction();

function start() {
  backend.value = props.worker.backend;
  model.value = props.worker.model;
  error.value = null;
  open.value = true;
}

// Another backend has other models
watch(backend, now => {
  model.value = now === props.worker.backend ? props.worker.model : '';
});

const name = computed(() => (model.value ?? '').trim());
const same = computed(
  () => backend.value === props.worker.backend && name.value === props.worker.model
);

async function move() {
  const to = backend.value;
  if (to === undefined || to === '' || name.value === '' || same.value) return;
  const chosen = name.value;
  const ok = await run(
    () => api.patchWorkersById(props.worker.id, { backend: to, model: chosen }),
    [keys.snapshot, keys.status]
  );
  if (!ok) return;
  open.value = false;
  emit('moved', `It runs on ${to} / ${chosen} from its next turn on.`);
}
</script>

<template>
  <button class="button small" type="button" @click="start">
    <Cpu aria-hidden="true" />Change model
  </button>
  <SettingsDialog
    v-model:open="open"
    :title="`Change the model of ${worker.name}`"
    description="From its next turn on; a turn that runs now finishes on the old one. It keeps its work and its history. Its position's template stays as it is."
  >
    <form class="stack-3" @submit.prevent="move">
      <div class="field">
        <label class="label" :for="`${id}-backend`">Backend</label>
        <BackendSelect :id="`${id}-backend`" v-model="backend" :disabled="busy" />
      </div>
      <div class="field">
        <label class="label" :for="`${id}-model`">Model</label>
        <ModelSelect :id="`${id}-model`" v-model="model" :backend="backend" :disabled="busy" />
      </div>
      <ErrorNote :error="error" />
      <div class="actions">
        <button class="button ghost" type="button" @click="open = false">Cancel</button>
        <button class="button primary" type="submit" :disabled="busy || same || !backend || name === ''">
          Change model
        </button>
      </div>
    </form>
  </SettingsDialog>
</template>

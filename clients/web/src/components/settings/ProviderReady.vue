<script setup lang="ts">
/** The last step of connecting a provider: it answers, and the CEO can move to one of its models. */
import type { PostProvidersByIdConnectResponse, Provider } from '@svanschooten/ai-office-contract';
import { CircleCheck } from '@lucide/vue';
import { ref } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';

const props = defineProps<{ result: PostProvidersByIdConnectResponse; provider: Provider | undefined }>();
const moveCeo = defineModel<boolean>('moveCeo', { required: true });
const emit = defineEmits<{ done: [] }>();

const model = ref(props.result.models[0]?.id ?? '');
const recommended = (id: string) => props.provider?.models.some(m => m.id === id) ?? false;
const { busy, error, run } = useAction();

async function finish() {
  const to = { backend: props.result.backend.id, model: model.value };
  const moves = moveCeo.value && model.value !== '';
  if (!moves || (await run(() => api.patchCeo(to), [keys.ceo, keys.status]))) emit('done');
}
</script>

<template>
  <form class="stack-3" @submit.prevent="finish">
    <p class="note tone-ok">
      <CircleCheck aria-hidden="true" />
      <span>
        {{ result.backend.id }} {{ result.created ? 'is set up' : 'is updated' }} and answers in
        {{ result.test.latencyMs }} ms, with {{ result.models.length }} models.
      </span>
    </p>
    <label class="field">
      <span class="label">Model</span>
      <select v-model="model" class="select">
        <option v-for="m in result.models" :key="m.id" :value="m.id">
          {{ m.name !== m.id ? `${m.name} (${m.id})` : m.id }}{{ recommended(m.id) ? ' — recommended' : '' }}
        </option>
      </select>
    </label>
    <label class="row">
      <input v-model="moveCeo" type="checkbox" />
      Move the CEO to it. New hires whose position names no backend follow the CEO.
    </label>
    <ErrorNote :error="error" />
    <div class="actions">
      <button class="button primary" type="submit" :disabled="busy">Done</button>
    </div>
  </form>
</template>

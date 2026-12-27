<script setup lang="ts">
/**
 * Connect a provider: Anthropic or OpenAI with a key, or a local server
 * (LM Studio, Ollama, any OpenAI-compatible one) by its address. The daemon
 * sets up the backend, tests it and lists its models. Then, optionally, the CEO
 * moves to it; new hires whose position names no backend follow the CEO.
 */
import type { PostProvidersByIdConnectResponse, Provider } from '@svanschooten/ai-office-contract';
import { CircleX } from '@lucide/vue';
import { computed, reactive, ref, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useBackends, useProviders } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { keySent, needsKeyAgain, type KeySource } from '@/lib/backends';
import ProviderKey from './ProviderKey.vue';
import ProviderPicker from './ProviderPicker.vue';
import ProviderReady from './ProviderReady.vue';
import SettingsDialog from './SettingsDialog.vue';

const open = defineModel<boolean>('open', { required: true });
const providers = useProviders();
const backends = useBackends();

const form = reactive({
  provider: undefined as string | undefined,
  from: 'paste' as KeySource,
  url: '',
  key: '',
  env: '',
  id: '',
  moveCeo: true,
});
const result = ref<PostProvidersByIdConnectResponse | undefined>(undefined);
const { busy, error, run } = useAction();

const chosen = computed<Provider | undefined>(() =>
  providers.data.value?.find(p => p.id === form.provider)
);
const local = computed(() => chosen.value?.kind === 'local');
/** The backend this changes, if it is already set up. */
const existing = computed(() =>
  backends.data.value?.find(
    b => b.id === form.id.trim() && b.type === chosen.value?.type
  )
);
/** Its own address, so that connecting again doesn't move it back to the default. */
const savedUrl = computed(() => existing.value?.url ?? chosen.value?.url ?? '');
const hasKey = computed(() => (existing.value?.api_key_source ?? 'none') !== 'none');
/** The stored key doesn't go along to another server. */
const keyAgain = computed(() => needsKeyAgain(existing.value, form.url));
const canKeep = computed(() => hasKey.value && !keyAgain.value);
const usualKey = computed(() => {
  if (local.value) return canKeep.value ? 'keep' : keyAgain.value ? 'paste' : 'none';
  return chosen.value?.env_set ? 'env' : 'paste';
});

// The backends can load after the dialog opens, and the id can be changed:
// follow them, unless the user filled in something else
watch(savedUrl, (now, before) => {
  if (form.url === before) form.url = now;
});
watch(usualKey, (now, before) => {
  if (form.from === before) form.from = now;
});

watch(open, isOpen => {
  if (!isOpen) return;
  result.value = undefined;
  error.value = null;
  form.key = '';
  form.provider ??= providers.data.value?.[0]?.id;
  form.url = savedUrl.value;
  form.from = usualKey.value;
});

// By id: a refetch after connecting gives a new object, which must not
// reset the form and hide the result
watch(() => chosen.value?.id, () => {
  const provider = chosen.value;
  if (provider === undefined) return;
  form.id = provider.id;
  form.env = provider.env ?? '';
  form.url = savedUrl.value;
  form.from = usualKey.value;
  result.value = undefined;
});

async function connect() {
  const provider = chosen.value;
  if (provider === undefined) return;
  await run(async () => {
    result.value = await api.postProvidersByIdConnect(provider.id, {
      backend_id: form.id.trim() || undefined,
      ...(form.url.trim() === '' ? {} : { url: form.url.trim() }),
      ...keySent(form.from, form),
    });
    form.key = '';
    // It is saved, even if the server didn't answer
    if (local.value && form.from === 'paste') form.from = 'keep';
  }, [keys.backends, keys.providers, keys.inbox, keys.status]);
}
</script>

<template>
  <SettingsDialog
    v-model:open="open"
    title="Connect a provider"
    description="Hosted providers bill you for what the office uses; a local server runs the models on your own hardware."
    wide
  >
    <ErrorNote :error="providers.error.value" />
    <form v-if="!result?.test.ok" class="stack-3" @submit.prevent="connect">
      <ProviderPicker v-model="form.provider" :providers="providers.data.value ?? []" />

      <template v-if="chosen">
        <label v-if="local" class="field">
          <span class="label">Address</span>
          <input
            v-model="form.url"
            class="input mono"
            type="url"
            :placeholder="chosen.url ?? 'http://localhost:8080/v1'"
            :required="chosen.url === undefined"
          />
          <span class="hint">
            Where the daemon reaches the server. If the daemon runs in WSL, a container or on
            another machine, <code>localhost</code> is not your desktop: use that machine's address.
          </span>
        </label>
        <ProviderKey
          v-model:from="form.from"
          v-model:secret="form.key"
          v-model:env="form.env"
          :provider="chosen"
          :keeps="canKeep"
          :only-for="keyAgain ? existing?.url : undefined"
        />
        <details>
          <summary class="muted small">Backend id</summary>
          <label class="field">
            <input v-model="form.id" class="input mono" pattern="[a-z0-9][a-z0-9._\-]*" />
            <span class="hint">An existing {{ chosen.name }} backend with this id is changed.</span>
          </label>
        </details>
      </template>

      <p v-if="result && !result.test.ok" class="note tone-danger" role="alert">
        <CircleX aria-hidden="true" />
        <span>
          {{ result.backend.id }} is saved, but it does not answer:
          {{ result.test.error?.replace(/\.+$/, '') }}. Check {{ local ? 'that the server runs and the address' : 'the key' }}
          and connect again.
        </span>
      </p>
      <ErrorNote :error="error" />
      <div class="actions">
        <button class="button ghost" type="button" @click="open = false">Cancel</button>
        <button class="button primary" type="submit" :disabled="busy || !chosen">
          {{ busy ? 'Testing…' : 'Connect' }}
        </button>
      </div>
    </form>

    <ProviderReady v-else v-model:move-ceo="form.moveCeo" :result="result" :provider="chosen" @done="open = false" />
  </SettingsDialog>
</template>

<style scoped>
.small { font-size: 12px; }
summary { cursor: pointer; }
</style>

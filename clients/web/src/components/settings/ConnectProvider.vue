<script setup lang="ts">
/**
 * Connect Anthropic or OpenAI: pick it, give a key, and the daemon sets up
 * the backend, tests it and lists its models. Then, optionally, the CEO
 * moves to it; new hires whose position names no backend follow the CEO.
 */
import type { PostProvidersByIdConnectResponse, Provider } from '@ai-office/contract';
import { CircleCheck, CircleX, ExternalLink, PlugZap } from '@lucide/vue';
import { computed, reactive, ref, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useProviders } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import SettingsDialog from './SettingsDialog.vue';

const open = defineModel<boolean>('open', { required: true });
const providers = useProviders();

const form = reactive({
  provider: undefined as string | undefined,
  from: 'paste' as 'paste' | 'env',
  key: '',
  env: '',
  id: '',
  model: '',
  moveCeo: true,
});
const result = ref<PostProvidersByIdConnectResponse | undefined>(undefined);
const { busy, error, run } = useAction();

const chosen = computed<Provider | undefined>(() =>
  providers.data.value?.find(p => p.id === form.provider)
);

watch(open, isOpen => {
  if (!isOpen) return;
  result.value = undefined;
  error.value = null;
  form.key = '';
  form.provider ??= providers.data.value?.[0]?.id;
});

watch(chosen, provider => {
  if (provider === undefined) return;
  form.id = provider.id;
  form.env = provider.env;
  form.from = provider.env_set ? 'env' : 'paste';
  result.value = undefined;
});

const recommended = (id: string) => chosen.value?.models.some(m => m.id === id) ?? false;

async function connect() {
  const provider = chosen.value;
  if (provider === undefined) return;
  await run(async () => {
    result.value = await api.postProvidersByIdConnect(provider.id, {
      backend_id: form.id.trim() || undefined,
      ...(form.from === 'paste'
        ? { api_key: form.key.trim() }
        : { api_key_env: form.env.trim() }),
    });
    form.key = '';
    form.model = result.value.models[0]?.id ?? '';
  }, [keys.backends, keys.providers, keys.inbox, keys.status]);
}

async function finish() {
  const connected = result.value;
  if (connected === undefined) return;
  if (!form.moveCeo || form.model === '') {
    open.value = false;
    return;
  }
  const done = await run(
    () => api.patchCeo({ backend: connected.backend.id, model: form.model }),
    [keys.ceo, keys.status]
  );
  if (done) open.value = false;
}
</script>

<template>
  <SettingsDialog
    v-model:open="open"
    title="Connect a provider"
    description="With an API key, the office calls the provider's models. You pay the provider for what it uses."
    wide
  >
    <ErrorNote :error="providers.error.value" />
    <form v-if="!result?.test.ok" class="stack-3" @submit.prevent="connect">
      <div class="providers" role="radiogroup" aria-label="Provider">
        <label
          v-for="p in providers.data.value ?? []"
          :key="p.id"
          class="panel provider"
          :class="{ on: form.provider === p.id }"
        >
          <input v-model="form.provider" class="sr-only" type="radio" name="provider" :value="p.id" />
          <PlugZap aria-hidden="true" />
          <div class="grow">
            <h3>{{ p.name }}</h3>
            <p class="muted small">
              <template v-if="p.backends.length">Set up as {{ p.backends.join(', ') }}. </template>
              <template v-if="p.env_set">{{ p.env }} is set on the daemon.</template>
            </p>
          </div>
        </label>
      </div>

      <template v-if="chosen">
        <a :href="chosen.keys_url" target="_blank" rel="noopener noreferrer" class="row small">
          <ExternalLink aria-hidden="true" class="icon" /> Create a {{ chosen.name }} API key
        </a>
        <div class="segmented" role="group" aria-label="Where the key comes from">
          <button type="button" :aria-pressed="form.from === 'paste'" @click="form.from = 'paste'">
            Paste a key
          </button>
          <button type="button" :aria-pressed="form.from === 'env'" @click="form.from = 'env'">
            Use a variable of the daemon
          </button>
        </div>
        <label v-if="form.from === 'paste'" class="field">
          <span class="label">API key</span>
          <input
            v-model="form.key"
            class="input mono"
            type="password"
            autocomplete="off"
            required
          />
          <span class="hint">
            Sent once, kept in <code>~/.ai-office/config/secrets.yaml</code> (readable by
            you alone), and never shown again.
          </span>
        </label>
        <label v-else class="field">
          <span class="label">Variable</span>
          <input v-model="form.env" class="input mono" required pattern="[A-Za-z_][A-Za-z0-9_]*" />
          <span class="hint">Set where the daemon runs, before it starts.</span>
        </label>
        <details>
          <summary class="muted small">Backend id</summary>
          <label class="field">
            <input v-model="form.id" class="input mono" pattern="[a-z0-9][a-z0-9._\-]*" />
            <span class="hint">An existing {{ chosen.name }} backend with this id gets the new key.</span>
          </label>
        </details>
      </template>

      <p v-if="result && !result.test.ok" class="note tone-danger" role="alert">
        <CircleX aria-hidden="true" />
        <span>
          {{ result.backend.id }} is saved, but it does not answer:
          {{ result.test.error }}. Check the key and connect again.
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

    <form v-else class="stack-3" @submit.prevent="finish">
      <p class="note tone-ok">
        <CircleCheck aria-hidden="true" />
        <span>
          {{ result.backend.id }} {{ result.created ? 'is set up' : 'is updated' }} and answers in
          {{ result.test.latencyMs }} ms, with {{ result.models.length }} models.
        </span>
      </p>
      <label class="field">
        <span class="label">Model</span>
        <select v-model="form.model" class="select">
          <option v-for="m in result.models" :key="m.id" :value="m.id">
            {{ m.name !== m.id ? `${m.name} (${m.id})` : m.id
            }}{{ recommended(m.id) ? ' — recommended' : '' }}
          </option>
        </select>
      </label>
      <label class="row">
        <input v-model="form.moveCeo" type="checkbox" />
        Move the CEO to it. New hires whose position names no backend follow the CEO.
      </label>
      <ErrorNote :error="error" />
      <div class="actions">
        <button class="button primary" type="submit" :disabled="busy">Done</button>
      </div>
    </form>
  </SettingsDialog>
</template>

<style scoped>
.providers { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: var(--space-2); }
.provider { display: flex; gap: var(--space-2); align-items: flex-start; cursor: pointer; }
.provider svg { width: 18px; height: 18px; color: var(--accent-fg); flex: none; margin-top: 2px; }
.provider.on { border-color: var(--accent-fg); box-shadow: inset 0 0 0 1px var(--accent-fg); }
.provider:focus-within { outline: 2px solid var(--accent-fg); outline-offset: 2px; }
.small { font-size: 12px; }
.icon { width: 14px; height: 14px; }
summary { cursor: pointer; }
</style>

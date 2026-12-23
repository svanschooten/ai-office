<script setup lang="ts">
/**
 * Connect a provider: Anthropic or OpenAI with a key, or a local server
 * (LM Studio, Ollama, any OpenAI-compatible one) by its address. The daemon
 * sets up the backend, tests it and lists its models. Then, optionally, the CEO
 * moves to it; new hires whose position names no backend follow the CEO.
 */
import type { PostProvidersByIdConnectResponse, Provider } from '@ai-office/contract';
import { CircleCheck, CircleX, ExternalLink, PlugZap, Server } from '@lucide/vue';
import { computed, reactive, ref, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useBackends, useProviders } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { needsKeyAgain } from '@/lib/backends';
import SettingsDialog from './SettingsDialog.vue';

const open = defineModel<boolean>('open', { required: true });
const providers = useProviders();
const backends = useBackends();

const form = reactive({
  provider: undefined as string | undefined,
  from: 'paste' as 'paste' | 'env' | 'keep' | 'none',
  url: '',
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
const local = computed(() => chosen.value?.kind === 'local');
const groups = computed(() =>
  [
    { kind: 'hosted', title: 'Hosted, with an API key' },
    { kind: 'local', title: 'On your machine or network' },
  ].map(g => ({ ...g, items: (providers.data.value ?? []).filter(p => p.kind === g.kind) }))
);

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

const recommended = (id: string) => chosen.value?.models.some(m => m.id === id) ?? false;

async function connect() {
  const provider = chosen.value;
  if (provider === undefined) return;
  await run(async () => {
    result.value = await api.postProvidersByIdConnect(provider.id, {
      backend_id: form.id.trim() || undefined,
      ...(form.url.trim() === '' ? {} : { url: form.url.trim() }),
      ...(form.from === 'paste'
        ? { api_key: form.key.trim() }
        : form.from === 'env'
          ? { api_key_env: form.env.trim() }
          : form.from === 'none'
            ? { api_key: null }
            : {}),
    });
    form.key = '';
    // It is saved, even if the server didn't answer
    if (local.value && form.from === 'paste') form.from = 'keep';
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
    description="Hosted providers bill you for what the office uses; a local server runs the models on your own hardware."
    wide
  >
    <ErrorNote :error="providers.error.value" />
    <form v-if="!result?.test.ok" class="stack-3" @submit.prevent="connect">
      <div role="radiogroup" aria-label="Provider" class="stack-2">
        <template v-for="g in groups" :key="g.kind">
          <h3 v-if="g.items.length" class="label">{{ g.title }}</h3>
          <div class="providers">
            <label
              v-for="p in g.items"
              :key="p.id"
              class="panel provider"
              :class="{ on: form.provider === p.id }"
            >
              <input v-model="form.provider" class="sr-only" type="radio" name="provider" :value="p.id" />
              <component :is="p.kind === 'local' ? Server : PlugZap" aria-hidden="true" />
              <div class="grow">
                <h4>{{ p.name }}</h4>
                <p class="muted small">{{ p.description }}</p>
                <p v-if="p.backends.length || p.env_set" class="muted small">
                  <template v-if="p.backends.length">Set up as {{ p.backends.join(', ') }}. </template>
                  <template v-if="p.env_set">{{ p.env }} is set on the daemon.</template>
                </p>
              </div>
            </label>
          </div>
        </template>
      </div>

      <template v-if="chosen && local">
        <label class="field">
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
        <div class="segmented" role="group" aria-label="Key">
          <button
            v-if="canKeep"
            type="button"
            :aria-pressed="form.from === 'keep'"
            @click="form.from = 'keep'"
          >
            Keep its key
          </button>
          <button type="button" :aria-pressed="form.from === 'none'" @click="form.from = 'none'">
            No key
          </button>
          <button type="button" :aria-pressed="form.from === 'paste'" @click="form.from = 'paste'">
            Paste a key
          </button>
          <button type="button" :aria-pressed="form.from === 'env'" @click="form.from = 'env'">
            Use a variable of the daemon
          </button>
        </div>
        <p v-if="keyAgain" class="muted small" role="status">
          This is another server. The stored key is only for {{ existing?.url }}: paste it again
          if this one needs it.
        </p>
      </template>
      <template v-else-if="chosen">
        <a
          v-if="chosen.keys_url"
          :href="chosen.keys_url"
          target="_blank"
          rel="noopener noreferrer"
          class="row small"
        >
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
      </template>
      <template v-if="chosen">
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
        <label v-else-if="form.from === 'env'" class="field">
          <span class="label">Variable</span>
          <input v-model="form.env" class="input mono" required pattern="[A-Za-z_][A-Za-z0-9_]*" />
          <span class="hint">Set where the daemon runs, before it starts. Another name must also be listed in config/api-key-variables.txt there.</span>
        </label>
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
.provider h4 { margin: 0; font-size: 14px; }
.provider { display: flex; gap: var(--space-2); align-items: flex-start; cursor: pointer; }
.provider svg { width: 18px; height: 18px; color: var(--accent-fg); flex: none; margin-top: 2px; }
.provider.on { border-color: var(--accent-fg); box-shadow: inset 0 0 0 1px var(--accent-fg); }
.provider:focus-within { outline: 2px solid var(--accent-fg); outline-offset: 2px; }
.small { font-size: 12px; }
.icon { width: 14px; height: 14px; }
summary { cursor: pointer; }
</style>

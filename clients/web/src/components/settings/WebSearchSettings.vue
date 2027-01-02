<script setup lang="ts">
/**
 * The search service behind `web_search`: choose one, give its key and test
 * it with one search, or turn searching off. The key goes to the daemon once
 * and is never shown again.
 */
import type { PostWebSearchConnectResponse, WebSearch } from '@svanschooten/ai-office-contract';
import { CircleCheck, CircleX, ExternalLink, Search } from '@lucide/vue';
import { computed, reactive, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useWebSearch } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';

type ServiceId = WebSearch['services'][number]['id'];
type KeyFrom = 'keep' | 'paste' | 'env';

const search = useWebSearch();
const form = reactive({
  service: undefined as ServiceId | undefined,
  from: 'paste' as KeyFrom,
  key: '',
  env: '',
});
const result = ref<PostWebSearchConnectResponse['test'] | undefined>(undefined);
const { busy, error, run } = useAction();

const state = computed(() => search.data.value);
const used = computed(() => state.value?.services.find(s => s.id === state.value?.service));
const chosen = computed(() => state.value?.services.find(s => s.id === form.service));
/** Whether the chosen service can go on with the key it has. */
const hasKey = computed(
  () =>
    chosen.value?.key_stored === true ||
    (chosen.value !== undefined && chosen.value.id === used.value?.id && state.value?.key_source !== 'none')
);
const usualKey = computed<KeyFrom>(() =>
  hasKey.value ? 'keep' : chosen.value?.env_set === true ? 'env' : 'paste'
);

// What is in use is chosen, also when it changes elsewhere, unless you chose another
watch(
  () => state.value?.service,
  (now, before) => {
    if (form.service === undefined || form.service === before) {
      form.service = now ?? form.service ?? state.value?.services[0]?.id;
    }
  },
  { immediate: true }
);
watch(
  () => chosen.value?.id,
  () => {
    form.from = usualKey.value;
    form.env = chosen.value?.env ?? '';
    form.key = '';
    result.value = undefined;
  },
  { immediate: true }
);
watch(usualKey, (now, before) => {
  if (form.from === before && form.key === '') form.from = now;
});

const keyText = computed(() => {
  const { key_source: source, key_env: env } = state.value ?? {};
  if (source === 'env') return `key from $${env ?? ''}`;
  return source === 'secret' ? 'key in secrets.yaml' : 'no key';
});

async function connect() {
  const service = form.service;
  if (service === undefined) return;
  result.value = undefined;
  await run(async () => {
    const { test } = await api.postWebSearchConnect({
      service,
      ...(form.from === 'paste'
        ? { api_key: form.key.trim() }
        : form.from === 'env'
          ? { api_key_env: form.env.trim() }
          : {}),
    });
    result.value = test;
    form.key = '';
    // It is saved, even if the search failed
    form.from = 'keep';
  }, [keys.webSearch, keys.settings, keys.inbox]);
}

async function turnOff() {
  result.value = undefined;
  await run(() => api.deleteWebSearch(), [keys.webSearch, keys.settings]);
}
</script>

<template>
  <section class="panel stack-3">
    <header class="row">
      <h2 class="grow">Web search</h2>
      <template v-if="state">
        <span v-if="used" class="badge" :class="state.key_source === 'none' || result?.ok === false ? 'tone-danger' : 'tone-ok'">
          {{ used.name }}, {{ keyText }}
        </span>
        <span v-else class="badge tone-warn">not set up</span>
      </template>
    </header>
    <p class="muted">
      <code>web_search</code> asks a search service with your own key. What workers search for
      goes to that service.
      <template v-if="state && !used">Until you connect one, workers go on without searching.</template>
    </p>
    <ErrorNote :error="search.error.value" />

    <form v-if="state && may('admin')" class="stack-3" @submit.prevent="connect">
      <div role="radiogroup" aria-label="Search service" class="services">
        <label v-for="s in state.services" :key="s.id" class="panel service" :class="{ on: form.service === s.id }">
          <input v-model="form.service" class="sr-only" type="radio" name="search-service" :value="s.id" />
          <Search aria-hidden="true" />
          <span class="grow">
            <b>{{ s.name }}</b>
            <span v-if="s.id === used?.id" class="muted small"> in use</span>
            <span v-if="s.env_set" class="muted small block">{{ s.env }} is set on the daemon.</span>
          </span>
        </label>
      </div>

      <template v-if="chosen">
        <a :href="chosen.keys_url" target="_blank" rel="noopener noreferrer" class="row small">
          <ExternalLink aria-hidden="true" class="icon" /> Create a {{ chosen.name }} API key
        </a>
        <div class="segmented" role="group" aria-label="Where the key comes from">
          <button v-if="hasKey" type="button" :aria-pressed="form.from === 'keep'" @click="form.from = 'keep'">
            Keep its key
          </button>
          <button type="button" :aria-pressed="form.from === 'paste'" @click="form.from = 'paste'">
            Paste a key
          </button>
          <button type="button" :aria-pressed="form.from === 'env'" @click="form.from = 'env'">
            Use a variable of the daemon
          </button>
        </div>
        <label v-if="form.from === 'paste'" class="field">
          <span class="label">API key</span>
          <input v-model="form.key" class="input mono" type="password" autocomplete="off" required />
          <span class="hint">
            Sent once, kept in <code>config/secrets.yaml</code> in the office's folder
            (readable by you alone), and never shown again.
          </span>
        </label>
        <label v-else-if="form.from === 'env'" class="field">
          <span class="label">Variable</span>
          <input v-model="form.env" class="input mono" required pattern="[A-Za-z_][A-Za-z0-9_]*" />
          <span class="hint">Set where the daemon runs, before it starts. Another name must also be listed in config/api-key-variables.txt there.</span>
        </label>
      </template>

      <p v-if="result" class="note" :class="result.ok ? 'tone-ok' : 'tone-danger'" :role="result.ok ? 'status' : 'alert'">
        <component :is="result.ok ? CircleCheck : CircleX" aria-hidden="true" />
        <span v-if="result.ok">A test search gave {{ result.results }} results. Workers can search now.</span>
        <span v-else>Saved, but a test search failed. {{ result.error }}.</span>
      </p>
      <ErrorNote :error="error" />
      <div class="row">
        <span class="hint muted grow">Testing takes one search, which counts towards your plan.</span>
        <button v-if="used" class="button danger" type="button" :disabled="busy" title="Also removes the stored keys" @click="turnOff">
          Turn off and remove keys
        </button>
        <button class="button primary" type="submit" :disabled="busy || !chosen">
          {{ busy ? 'Testing…' : form.from === 'keep' && chosen?.id === used?.id ? 'Test' : 'Connect' }}
        </button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.segmented { width: fit-content; }
.services { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: var(--space-2); }
.service { display: flex; gap: var(--space-2); align-items: flex-start; cursor: pointer; }
.service svg { width: 18px; height: 18px; color: var(--accent-fg); flex: none; margin-top: 2px; }
.service.on { border-color: var(--accent-fg); box-shadow: inset 0 0 0 1px var(--accent-fg); }
.service:focus-within { outline: 2px solid var(--accent-fg); outline-offset: 2px; }
.small { font-size: 12px; }
.block { display: block; }
.icon { width: 14px; height: 14px; }
</style>

<script setup lang="ts">
/**
 * Add a connection, or give one another key. A key is sent once and then
 * forgotten here, also when sending it went wrong.
 */
import type { McpConnection } from '@svanschooten/ai-office-contract';
import { ExternalLink } from '@lucide/vue';
import { computed, reactive, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useConnections, useConnectionServices } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import GoogleSetup from './GoogleSetup.vue';

type KeyFrom = 'none' | 'paste' | 'env';

const props = defineProps<{ connection?: McpConnection | undefined }>();
const emit = defineEmits<{ added: [id: string] }>();

const ADDRESS = 'address';
const services = useConnectionServices(() => may('admin'));
const connections = useConnections();
const { busy, error, run } = useAction();

const picked = ref<string | undefined>(undefined);
const choice = computed({
  get: () => picked.value ?? services.data.value?.[0]?.id ?? ADDRESS,
  set: value => (picked.value = value),
});
/** The service chosen, or the one the connection to change is at. */
const service = computed(() =>
  services.data.value?.find(s => (props.connection ? s.url === props.connection.url : s.id === choice.value))
);
/** It signs in; a connection that was given a key keeps taking one. */
const google = computed(() =>
  service.value?.sign_in === 'google' && (!props.connection || props.connection.keySource === 'sign-in')
    ? service.value
    : undefined
);
/** A service always needs a key, and a new key is asked for one. */
const needsKey = computed(() => props.connection !== undefined || service.value !== undefined);
const usualFrom = computed<KeyFrom>(() =>
  service.value?.env_set === true ? 'env' : needsKey.value ? 'paste' : 'none'
);

const form = reactive({ name: '', url: '', local: false, from: 'paste' as KeyFrom, key: '', env: '', sending: false });
watch(
  () => service.value?.id ?? ADDRESS,
  () => {
    form.from = usualFrom.value;
    form.env = service.value?.env ?? '';
    form.key = '';
    form.sending = false;
  },
  { immediate: true }
);
watch(
  () => form.from,
  () => (form.key = '')
);

const id = computed(() => props.connection?.id ?? service.value?.id ?? form.name.trim());
/** Signing in to add this one: that ends at the office, not here. */
const signing = ref(false);
watch(id, () => (signing.value = false));
const taken = computed(
  // Not while adding: the list then has the new one already
  () => !busy.value && !signing.value && props.connection === undefined && (connections.data.value?.some(c => c.id === id.value) ?? false)
);
const lost = ref(false);

async function save() {
  if (taken.value) return;
  const given =
    form.from === 'paste'
      ? { api_key: form.key.trim() }
      : form.from === 'env'
        ? { api_key_env: form.env.trim() }
        : {};
  const name = id.value;
  const pasted = form.from === 'paste';
  lost.value = false;
  form.key = '';
  const ok = await run(
    () =>
      props.connection
        ? api.patchConnectionsById(name, given)
        : api.postConnections({
            id: name,
            ...(service.value
              ? { service: service.value.id, ...(form.sending && service.value.can_send ? { sending: true } : {}) }
              : { url: form.url.trim(), ...(form.local ? { local: true } : {}) }),
            ...given,
          }),
    [keys.connections, keys.inbox]
  );
  if (ok) emit('added', name);
  else lost.value = pasted;
}
</script>

<template>
  <component :is="google ? 'div' : 'form'" class="stack-3" @submit.prevent="google || save()">
    <ErrorNote :error="services.error.value" />
    <label v-if="!connection" class="field">
      <span class="label">Service</span>
      <select v-model="choice" class="select" name="service">
        <option v-for="s in services.data.value ?? []" :key="s.id" :value="s.id">{{ s.name }}</option>
        <option :value="ADDRESS">Another address</option>
      </select>
    </label>

    <template v-if="!connection && !service">
      <label class="field">
        <span class="label">Name</span>
        <input v-model="form.name" class="input mono" name="name" required pattern="[a-z][a-z0-9\-]{0,19}" />
        <span class="hint">Small letters, digits and dashes, at most 20, starting with a letter.</span>
      </label>
      <label class="field">
        <span class="label">Address</span>
        <input v-model="form.url" class="input mono" name="url" type="url" required />
        <span class="hint">The address of an MCP server, starting with https:// or http://.</span>
      </label>
      <label class="row">
        <input v-model="form.local" type="checkbox" name="local" />
        <span>On this computer or my own network</span>
      </label>
    </template>

    <p v-if="taken" class="note tone-warn" role="alert">
      <span>You already have a connection called "{{ id }}". {{ google ? 'Sign in again with its "Sign in again" button' : 'Give it a new key with its "New key" button' }}, or remove it first.</span>
    </p>

    <template v-if="google">
      <GoogleSetup v-if="!taken" :key="google.id" :service="google" :connection="connection" @signing="signing = true" @added="emit('added', $event)">
        <slot />
      </GoogleSetup>
      <div v-else class="row"><span class="grow" /><slot /></div>
    </template>
    <template v-else>
      <template v-if="service">
        <fieldset v-if="!connection && service.can_send" class="stack choice">
          <legend class="label">What its tools can do</legend>
          <label class="row pick"><input v-model="form.sending" type="radio" name="sending" :value="false" /><span>Only reading</span></label>
          <label class="row pick"><input v-model="form.sending" type="radio" name="sending" :value="true" /><span>Also tools that send, such as writing a comment</span></label>
        </fieldset>
        <p class="muted">{{ form.sending ? (service.sending_key_advice ?? service.key_advice) : service.key_advice }}</p>
        <a :href="service.keys_url" target="_blank" rel="noopener noreferrer" class="row small">
          <ExternalLink aria-hidden="true" class="icon" /> Make a key at {{ service.name }}
        </a>
      </template>

      <div class="segmented keys-from" role="group" aria-label="Where the key comes from">
        <button v-if="!needsKey" type="button" :aria-pressed="form.from === 'none'" @click="form.from = 'none'">No key</button>
        <button type="button" :aria-pressed="form.from === 'paste'" @click="form.from = 'paste'">Paste a key</button>
        <button type="button" :aria-pressed="form.from === 'env'" @click="form.from = 'env'">Use a variable of the daemon</button>
      </div>
      <label v-if="form.from === 'paste'" class="field">
        <span class="label">Key</span>
        <input v-model="form.key" class="input mono" name="key" type="password" autocomplete="off" required />
        <span class="hint">
          Sent once, kept in <code>config/secrets.yaml</code> in the office's folder
          (readable by you alone), and never shown again.
        </span>
      </label>
      <label v-else-if="form.from === 'env'" class="field">
        <span class="label">Variable</span>
        <input v-model="form.env" class="input mono" name="env" required pattern="[A-Za-z_][A-Za-z0-9_]*" />
        <span class="hint">Set where the daemon runs, before it starts. A name that isn't the service's own must also be listed in config/api-key-variables.txt there.</span>
      </label>

      <ErrorNote :error="error" />
      <p v-if="lost" class="muted small">The key was cleared here. Paste it again to retry.</p>
      <div class="row">
        <span class="grow" />
        <slot />
        <button class="button primary" type="submit" :disabled="busy || taken">
          {{ busy ? 'Trying it…' : connection ? 'Save the new key' : 'Add' }}
        </button>
      </div>
    </template>
  </component>
</template>

<style scoped>
.keys-from { width: fit-content; max-width: 100%; flex-wrap: wrap; }
.small { font-size: 12px; }
.choice { border: 0; margin: 0; padding: 0; min-width: 0; }
.pick { flex-wrap: nowrap; cursor: pointer; }
.icon { width: 14px; height: 14px; }
</style>

<script setup lang="ts">
/** Where the key of a provider comes from: pasted, a variable of the daemon, the one it has, or none. */
import type { Provider } from '@svanschooten/ai-office-contract';
import { ExternalLink } from '@lucide/vue';
import { computed } from 'vue';
import type { KeySource } from '@/lib/backends';

const props = defineProps<{
  provider: Provider;
  /** It has a key, which can stay at this address. */
  keeps: boolean;
  /** The other address that its stored key is only for. */
  onlyFor: string | undefined;
}>();
const from = defineModel<KeySource>('from', { required: true });
const secret = defineModel<string>('secret', { required: true });
const env = defineModel<string>('env', { required: true });

const LABELS: Record<KeySource, string> = {
  keep: 'Keep its key',
  none: 'No key',
  paste: 'Paste a key',
  env: 'Use a variable of the daemon',
};
const local = computed(() => props.provider.kind === 'local');
const sources = computed<KeySource[]>(() => [
  ...(local.value && props.keeps ? (['keep'] as const) : []),
  ...(local.value ? (['none'] as const) : []),
  'paste',
  'env',
]);
</script>

<template>
  <a v-if="!local && provider.keys_url" :href="provider.keys_url" target="_blank" rel="noopener noreferrer" class="row small">
    <ExternalLink aria-hidden="true" class="icon" /> Create a {{ provider.name }} API key
  </a>
  <div class="segmented" role="group" :aria-label="local ? 'Key' : 'Where the key comes from'">
    <button v-for="source in sources" :key="source" type="button" :aria-pressed="from === source" @click="from = source">
      {{ LABELS[source] }}
    </button>
  </div>
  <p v-if="local && onlyFor !== undefined" class="muted small" role="status">
    This is another server. The stored key is only for {{ onlyFor }}: paste it again if this one needs it.
  </p>
  <label v-if="from === 'paste'" class="field">
    <span class="label">API key</span>
    <input v-model="secret" class="input mono" type="password" autocomplete="off" required />
    <span class="hint">
      Sent once, kept in <code>config/secrets.yaml</code> in the office's folder (readable by you alone), and never shown again.
    </span>
  </label>
  <label v-else-if="from === 'env'" class="field">
    <span class="label">Variable</span>
    <input v-model="env" class="input mono" required pattern="[A-Za-z_][A-Za-z0-9_]*" />
    <span class="hint">Set where the daemon runs, before it starts. Another name must also be listed in config/api-key-variables.txt there.</span>
  </label>
</template>

<style scoped>
.small { font-size: 12px; }
.icon { width: 14px; height: 14px; }
</style>

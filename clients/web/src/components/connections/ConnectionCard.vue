<script setup lang="ts">
/** One connection: where it is, what is on, and what the user can do with it. */
import type { McpConnection } from '@svanschooten/ai-office-contract';
import { KeyRound, RefreshCw, Trash2, TriangleAlert, Wrench } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import SettingsDialog from '@/components/settings/SettingsDialog.vue';
import { useAction } from '@/lib/action';
import { visibleLine } from '@/lib/connections';
import ConnectionForm from './ConnectionForm.vue';
import ConnectionTools from './ConnectionTools.vue';

const props = defineProps<{ connection: McpConnection; open?: boolean }>();
const { busy, error, run } = useAction();

const tools = ref(false);
watch(
  () => props.open,
  open => {
    if (open) tools.value = true;
  },
  { immediate: true }
);
const rekey = ref(false);

const on = computed(() => props.connection.tools.filter(t => t.state === 'on').length);
const projects = computed(() => {
  const n = props.connection.projects.length;
  return n === 1 ? '1 project' : `${n} projects`;
});
const keyText = computed(() => {
  const { keySource, keyEnv } = props.connection;
  if (keySource === 'none') return 'no key';
  return keySource === 'env' ? `key from $${keyEnv ?? ''}` : 'key in secrets.yaml';
});

const check = () => run(() => api.postConnectionsByIdCheck(props.connection.id), [keys.connections, keys.inbox]);
const removed = useAction();
const remove = async () => {
  if (!(await removed.run(() => api.deleteConnectionsById(props.connection.id), [keys.connections, keys.inbox]))) {
    throw removed.error.value;
  }
};
</script>

<template>
  <article class="panel stack connection" :data-connection="connection.id">
    <header class="row">
      <h3 class="grow name">{{ connection.id }}</h3>
      <span class="badge" :class="on > 0 ? 'tone-ok' : 'tone-muted'">{{ on }} of {{ connection.tools.length }} tools on</span>
    </header>
    <dl class="fact-list">
      <dt>Address</dt><dd class="mono">{{ visibleLine(connection.url) }}</dd>
      <dt>Key</dt><dd>{{ keyText }}</dd>
      <dt>Used by</dt><dd>{{ projects }}</dd>
    </dl>
    <p v-if="connection.problem" class="note tone-danger">
      <TriangleAlert aria-hidden="true" />
      <span class="problem">The last try failed: {{ visibleLine(connection.problem) }}</span>
    </p>
    <ErrorNote :error="error" />
    <div class="row">
      <button type="button" class="button small" :aria-expanded="tools" @click="tools = !tools"><Wrench aria-hidden="true" />Tools</button>
      <template v-if="may('admin')">
        <button type="button" class="button small" :disabled="busy" title="Reads the tools again" @click="check">
          <RefreshCw aria-hidden="true" />{{ busy ? 'Checking…' : 'Check' }}
        </button>
        <button type="button" class="button small" @click="rekey = true"><KeyRound aria-hidden="true" />New key</button>
        <span class="grow" />
        <ActionDialog
          label="Remove"
          :title="`Remove ${connection.id}?`"
          :description="`The office forgets its key, and ${projects} ${connection.projects.length === 1 ? 'loses' : 'lose'} its tools. If nothing else uses the key, withdraw it at the service too.`"
          variant="danger"
          small
          :action="remove"
        >
          <template #icon><Trash2 aria-hidden="true" /></template>
        </ActionDialog>
      </template>
    </div>
    <ConnectionTools v-if="tools" :connection="connection" />
    <SettingsDialog v-model:open="rekey" :title="`New key for ${connection.id}`" description="It is tried first. The old key stays if the new one doesn't work.">
      <ConnectionForm :connection="connection" @added="rekey = false">
        <button type="button" class="button ghost" @click="rekey = false">Cancel</button>
      </ConnectionForm>
    </SettingsDialog>
  </article>
</template>

<style scoped>
.connection { grid-template-columns: minmax(0, 1fr); }
.connection header { flex-wrap: wrap; }
.name, .problem { overflow-wrap: anywhere; min-width: 0; }
</style>

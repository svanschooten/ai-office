<script setup lang="ts">
import type { Backend, BackendTest } from '@ai-office/contract';
import { Activity, List, Pencil, PlugZap, Plus, Play, Trash2 } from '@lucide/vue';
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, describeError } from '@/api/client';
import { keys } from '@/api/keys';
import { useStatus } from '@/api/queries';
import { useBackends, useCeoModel, useModels } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { faultOf, keyLabel, limitsText } from '@/lib/backends';
import BackendForm from './BackendForm.vue';
import ConnectProvider from './ConnectProvider.vue';
import RemoveBackend from './RemoveBackend.vue';
import SettingsDialog from './SettingsDialog.vue';

const backends = useBackends();
const status = useStatus();
const ceo = useCeoModel();
const route = useRoute();
const router = useRouter();

const connecting = ref(false);
const editing = ref<Backend | undefined>(undefined);
const formOpen = ref(false);
const removing = ref<Backend | undefined>(undefined);
const removeOpen = ref(false);
const listing = ref<string | undefined>(undefined);
const listOpen = ref(false);

// The inbox's "Connect a provider" lands here with ?connect
watch(
  () => route.query['connect'],
  value => {
    if (value === undefined) return;
    connecting.value = true;
    void router.replace({ query: {} });
  },
  { immediate: true }
);

function edit(backend: Backend | undefined) {
  editing.value = backend;
  formOpen.value = true;
}
function remove(backend: Backend) {
  removing.value = backend;
  removeOpen.value = true;
}
function showModels(id: string) {
  listing.value = id;
  listOpen.value = true;
}

const tests = reactive<Record<string, BackendTest | { error: string; ok: false; latencyMs: 0 }>>({});
const testing = reactive<Record<string, boolean>>({});
async function test(id: string) {
  testing[id] = true;
  try {
    tests[id] = await api.postBackendsByIdTest(id);
  } catch (e) {
    tests[id] = { ok: false, latencyMs: 0, error: describeError(e) };
  } finally {
    testing[id] = false;
  }
}

const { error: actionError, run } = useAction();
const resume = (id: string) =>
  run(() => api.postBackendsByIdResume(id), [keys.status, keys.backends]);

const others = computed(
  () => backends.data.value?.filter(b => b.id !== removing.value?.id) ?? []
);
const listed = useModels(listing, listOpen);

// The CEO's backend and model
const ceoForm = reactive({ backend: '', model: '' });
watch(
  () => ceo.data.value?.ceo,
  (current, previous) => {
    // A change from elsewhere is taken over unless you are editing
    const editing =
      previous !== undefined &&
      (ceoForm.backend !== previous.backend ||
        ceoForm.model.trim() !== previous.model);
    if (editing) return;
    ceoForm.backend = current?.backend ?? '';
    ceoForm.model = current?.model ?? '';
  },
  { immediate: true }
);
// Listing models calls the provider: only once the model field is used
const ceoModelsWanted = ref(false);
const ceoModels = useModels(
  () => (ceoForm.backend === '' ? undefined : ceoForm.backend),
  () =>
    ceoModelsWanted.value &&
    (backends.data.value?.some(b => b.id === ceoForm.backend) ?? false)
);
const ceoChanged = computed(
  () =>
    ceo.data.value !== undefined &&
    (ceoForm.backend !== ceo.data.value.ceo.backend ||
      ceoForm.model.trim() !== ceo.data.value.ceo.model)
);
const ceoAction = useAction();
function moveCeo() {
  void ceoAction.run(
    () =>
      api.patchCeo(
        { backend: ceoForm.backend, model: ceoForm.model.trim() },
        { ifMatch: ceo.data.value?.etag }
      ),
    [keys.ceo, keys.status]
  );
}
</script>

<template>
  <div class="stack-3 tab-panel">
    <div class="row">
      <p class="muted grow">
        Where the office's models run. Each call goes to the backend its agent
        names; a change applies from the next call.
      </p>
      <button class="button" type="button" @click="edit(undefined)">
        <Plus aria-hidden="true" />Add a backend
      </button>
      <button class="button primary" type="button" @click="connecting = true">
        <PlugZap aria-hidden="true" />Connect a provider
      </button>
    </div>

    <ErrorNote :error="backends.error.value" />
    <ErrorNote :error="actionError" />
    <p v-if="backends.data.value?.length === 0" class="empty">
      No backend yet: no agent can work. Connect a provider, or add a local
      server such as LM Studio or Ollama.
    </p>

    <div v-if="backends.data.value?.length" class="panel">
      <div class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Backend</th>
            <th>URL</th>
            <th>Key</th>
            <th>Limits</th>
            <th>State</th>
            <th><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="b in backends.data.value" :key="b.id">
            <td>
              <b class="mono">{{ b.id }}</b>
              <div class="muted small">{{ b.type }}</div>
            </td>
            <td class="mono small">{{ b.url ?? 'default' }}</td>
            <td>
              <span class="badge" :class="`tone-${keyLabel(b).tone}`">{{ keyLabel(b).text }}</span>
            </td>
            <td class="small">{{ limitsText(b) || '—' }}</td>
            <td class="small">
              <span v-if="faultOf(status.data.value, b.id)" class="badge tone-danger" :title="faultOf(status.data.value, b.id)?.failure.message">
                {{ faultOf(status.data.value, b.id)?.failure.reason }}
              </span>
              <span v-else-if="testing[b.id]" class="badge tone-muted">testing…</span>
              <span v-else-if="tests[b.id]" class="badge" :class="tests[b.id]!.ok ? 'tone-ok' : 'tone-danger'" :title="tests[b.id]!.error">
                {{ tests[b.id]!.ok ? `answers, ${tests[b.id]!.latencyMs} ms` : 'does not answer' }}
              </span>
              <span v-else class="muted">—</span>
              <div v-if="!testing[b.id] && tests[b.id] && !tests[b.id]!.ok" class="muted small error">{{ tests[b.id]!.error }}</div>
            </td>
            <td>
              <div class="row nowrap">
                <button class="button small ghost" type="button" :disabled="testing[b.id]" title="Test" @click="test(b.id)">
                  <Activity aria-hidden="true" /><span>Test</span>
                </button>
                <button class="button small ghost" type="button" title="Models" @click="showModels(b.id)">
                  <List aria-hidden="true" /><span class="sr-only">Models</span>
                </button>
                <button v-if="faultOf(status.data.value, b.id)" class="button small" type="button" @click="resume(b.id)">
                  <Play aria-hidden="true" />Resume
                </button>
                <button class="button small ghost" type="button" title="Change" @click="edit(b)">
                  <Pencil aria-hidden="true" /><span class="sr-only">Change</span>
                </button>
                <button class="button small ghost" type="button" title="Remove" @click="remove(b)">
                  <Trash2 aria-hidden="true" /><span class="sr-only">Remove</span>
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      </div>
    </div>

    <section class="panel stack-3">
      <header><h2>The CEO's model</h2></header>
      <p class="muted">
        The CEO, and new hires whose position names no backend, call this model.
        Saved in <code>ceo.yaml</code>; applies from the CEO's next turn.
      </p>
      <ErrorNote :error="ceo.error.value" />
      <form class="row" @submit.prevent="moveCeo">
        <select v-model="ceoForm.backend" class="select narrow" aria-label="Backend">
          <option v-for="b in backends.data.value ?? []" :key="b.id" :value="b.id">{{ b.id }}</option>
        </select>
        <input
          v-model="ceoForm.model"
          class="input mono grow"
          list="ceo-models"
          aria-label="Model"
          required
          @focus="ceoModelsWanted = true"
        />
        <datalist id="ceo-models">
          <option v-for="m in ceoModels.data.value ?? []" :key="m.id" :value="m.id" />
        </datalist>
        <button class="button primary" type="submit" :disabled="!ceoChanged || ceoAction.busy.value">
          Save
        </button>
      </form>
      <ErrorNote :error="ceoAction.error.value" />
    </section>

    <ConnectProvider v-model:open="connecting" />
    <BackendForm v-model:open="formOpen" :backend="editing" />
    <RemoveBackend v-if="removing" v-model:open="removeOpen" :backend="removing" :others="others" />
    <SettingsDialog v-model:open="listOpen" :title="`Models of ${listing}`">
      <p v-if="listed.isLoading.value" class="muted">Asking the backend…</p>
      <ErrorNote :error="listed.error.value" />
      <ul v-if="listed.data.value" class="models">
        <li v-for="m in listed.data.value" :key="m.id" class="mono">
          {{ m.id }}<span v-if="m.name !== m.id" class="muted"> — {{ m.name }}</span>
        </li>
      </ul>
    </SettingsDialog>
  </div>
</template>

<style scoped>
.small { font-size: 12px; }
.nowrap { flex-wrap: nowrap; gap: 2px; justify-content: flex-end; }
.narrow { width: auto; min-width: 160px; }
.error { max-width: 260px; overflow-wrap: anywhere; }
.models { margin: 0; padding-left: 18px; max-height: 50vh; overflow: auto; display: grid; gap: 2px; }
</style>

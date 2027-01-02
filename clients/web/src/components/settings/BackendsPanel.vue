<script setup lang="ts">
import type { Backend, BackendTest } from '@svanschooten/ai-office-contract';
import { Activity, List, Pencil, PlugZap, Plus, Play, Trash2 } from '@lucide/vue';
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, describeError } from '@/api/client';
import { keys } from '@/api/keys';
import { useStatus } from '@/api/queries';
import { useBackends, useCeoModel, useModels } from '@/api/settings';
import BackendSelect from '@/components/BackendSelect.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import ModelSelect from '@/components/ModelSelect.vue';
import { useAction } from '@/lib/action';
import { faultOf, keyLabel, limitsText, waitOf } from '@/lib/backends';
import { dateTime } from '@/lib/format';
import BackendCredit from './BackendCredit.vue';
import BackendForm from './BackendForm.vue';
import ConnectProvider from './ConnectProvider.vue';
import RemoveBackend from './RemoveBackend.vue';
import SettingsDialog from './SettingsDialog.vue';

const props = defineProps<{ /** The one whose rack was clicked. */ marked?: string | undefined }>();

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

const rows = ref<HTMLElement | null>(null);
watch(
  [() => props.marked, () => backends.data.value !== undefined],
  async () => {
    await nextTick();
    rows.value?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' });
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
  <div class="stack-3 tab-panel backends">
    <div class="row">
      <p class="muted grow lead">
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
            <th class="roomy">URL</th>
            <th>Key</th>
            <th class="roomy">Limits</th>
            <th>State</th>
            <th><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody ref="rows">
          <tr v-for="b in backends.data.value" :key="b.id" :aria-current="b.id === marked ? 'true' : undefined">
            <td>
              <b class="mono">{{ b.id }}</b>
              <div class="muted small">{{ b.type }}</div>
              <div v-if="b.url" class="mono small url">{{ b.url }}</div>
            </td>
            <td class="mono small roomy">{{ b.url ?? 'default' }}</td>
            <td>
              <span class="badge" :class="`tone-${keyLabel(b).tone}`">{{ keyLabel(b).text }}</span>
            </td>
            <td class="small roomy">{{ limitsText(b) || '—' }}</td>
            <td class="small">
              <span v-if="faultOf(status.data.value, b.id)" class="badge tone-danger" :title="faultOf(status.data.value, b.id)?.failure.message">
                {{ faultOf(status.data.value, b.id)?.failure.reason }}
              </span>
              <template v-else-if="waitOf(status.data.value, b.id)">
                <span class="badge tone-warn away">away since {{ dateTime(waitOf(status.data.value, b.id)!.since) }}</span>
                <div class="muted small error">{{ waitOf(status.data.value, b.id)!.error }}. Its agents go on by themselves once it answers.</div>
              </template>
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

    <section v-if="backends.data.value?.length" class="panel stack-3">
      <header><h2>Credit left</h2></header>
      <dl class="credits">
        <template v-for="b in backends.data.value" :key="b.id">
          <dt class="mono">{{ b.id }}</dt>
          <dd><BackendCredit :id="b.id" /></dd>
        </template>
      </dl>
    </section>

    <section class="panel stack-3">
      <header><h2>The CEO's model</h2></header>
      <p class="muted">
        The CEO, and new hires whose position names no backend, call this model.
        Saved in <code>ceo.yaml</code>; applies from the CEO's next turn.
      </p>
      <ErrorNote :error="ceo.error.value" />
      <form class="row ceo" @submit.prevent="moveCeo">
        <BackendSelect v-model="ceoForm.backend" class="narrow" label="Backend" />
        <ModelSelect v-model="ceoForm.model" class="grow" label="Model" :backend="ceoForm.backend || undefined" />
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
.backends { container-type: inline-size; }
.backends > * { min-width: 0; }
/* In the engine room's panel: the address under the name, and the limits in the form alone */
.url { display: none; overflow-wrap: anywhere; }
@container (max-width: 880px) {
  .roomy { display: none; }
  .url { display: block; }
}
tr[aria-current='true'] { background: color-mix(in srgb, var(--accent-fill) 14%, transparent); }
.credits { margin: 0; display: grid; grid-template-columns: fit-content(40%) 1fr; gap: var(--space-2) var(--space-4); }
.credits dt { overflow-wrap: anywhere; }
.credits dd { margin: 0; }
.nowrap { flex-wrap: nowrap; gap: 2px; justify-content: flex-end; }
.ceo { align-items: flex-start; }
.narrow { width: auto; min-width: 160px; }
.error { max-width: 260px; overflow-wrap: anywhere; }
.away { white-space: normal; }
.models { margin: 0; padding-left: 18px; max-height: 50vh; overflow: auto; display: grid; gap: 2px; }
</style>

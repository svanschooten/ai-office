<script setup lang="ts">
/**
 * A position template as YAML. Saving a shipped one makes your own copy in
 * ~/.ai-office/positions; workers already hired move to it with a reload.
 */
import { RotateCcw } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useSnapshot } from '@/api/queries';
import { usePositionDetail } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { sandboxOf, setSandbox, type SandboxKey } from '@/lib/position-yaml';

const props = defineProps<{ id?: string | undefined }>();
const emit = defineEmits<{ created: [id: string] }>();

const detail = usePositionDetail(() => props.id);
const snapshot = useSnapshot();
const text = ref('');
const loaded = ref('');

const STARTER = `id: reviewer
name: Reviewer
description: Reviews the work of the team
system_prompt: |
  You review the work of your team: read what was made, check it against
  the task's definition of done, and say what to fix.
tools:
  allowed: [read_file, list_files, write_note, ask_worker]
`;

watch(
  () => detail.data.value?.position.yaml,
  yaml => {
    if (props.id === undefined) {
      text.value = loaded.value = STARTER;
    } else if (yaml !== undefined && (text.value === loaded.value || text.value === '')) {
      // Taken over unless you are editing: the file changed elsewhere
      text.value = loaded.value = yaml;
    }
  },
  { immediate: true }
);

/** The sandbox as the text says; undefined while it can't be read. */
const sandbox = computed(() => sandboxOf(text.value));
const set = (key: SandboxKey, event: Event) => {
  const value = (event.target as HTMLInputElement).value;
  text.value = setSandbox(text.value, key, value);
};

const changed = computed(() => text.value !== loaded.value);
const hired = computed(
  () =>
    snapshot.data.value?.workers.filter(
      w => w.position === props.id && w.status !== 'terminated'
    ) ?? []
);

const { busy, error, run } = useAction();
const reloaded = ref<string | undefined>(undefined);

async function save() {
  reloaded.value = undefined;
  if (props.id === undefined) {
    let created = '';
    const ok = await run(async () => {
      created = (await api.postPositions({ yaml: text.value })).id;
    }, [keys.positions]);
    if (ok) emit('created', created);
    return;
  }
  const id = props.id;
  const ok = await run(
    () =>
      api.putPositionsById(
        id,
        { yaml: text.value },
        { ifMatch: detail.data.value?.etag }
      ),
    [keys.positions, keys.positionDetail(id)]
  );
  if (ok) loaded.value = text.value;
}

async function reloadWorkers() {
  let moved = 0;
  await run(async () => {
    for (const worker of hired.value) {
      const answer = await api.postWorkersByIdReload(worker.id);
      if (answer.moved) moved += 1;
    }
  }, [keys.snapshot]);
  reloaded.value =
    moved === 0
      ? 'They were up to date.'
      : `${moved} move${moved === 1 ? 's' : ''} to this version at the next turn. Their models stay as they are.`;
}
</script>

<template>
  <section class="panel stack-3">
    <header class="row">
      <h2 class="grow">{{ id === undefined ? 'New position' : detail.data.value?.position.name ?? id }}</h2>
      <template v-if="detail.data.value">
        <span class="badge tone-muted">{{ detail.data.value.position.level }}</span>
        <span class="badge tone-muted mono" title="Version">{{ detail.data.value.position.version.slice(0, 8) }}</span>
      </template>
    </header>
    <p v-if="detail.data.value" class="muted small">
      <code>{{ detail.data.value.position.file }}</code>
      <template v-if="detail.data.value.position.level === 'builtin'">
        — shipped with the office; saving makes your own copy.
      </template>
    </p>
    <p v-else-if="id === undefined" class="muted small">
      Saved in <code>~/.ai-office/positions</code>; its <code>id</code> names it.
    </p>
    <ul v-if="detail.data.value?.position.warnings.length" class="note tone-warn warnings">
      <li v-for="w in detail.data.value.position.warnings" :key="w">{{ w }}</li>
    </ul>
    <ErrorNote :error="detail.error.value" />
    <fieldset class="sandbox" :disabled="!sandbox" aria-describedby="sandbox-help">
      <legend>Sandbox</legend>
      <label for="sandbox-network">Network</label>
      <select
        id="sandbox-network"
        class="select"
        aria-describedby="sandbox-help"
        :value="sandbox?.network ?? ''"
        @change="set('network', $event)"
      >
        <option value="">Office default (config.yaml)</option>
        <option value="none">none</option>
        <option value="egress">egress</option>
      </select>
      <label for="sandbox-image">Image</label>
      <input
        id="sandbox-image"
        class="input mono"
        aria-describedby="sandbox-help"
        placeholder="Office default"
        :value="sandbox?.image ?? ''"
        @input="set('image', $event)"
      />
      <label for="sandbox-browser-image">Browser image</label>
      <input
        id="sandbox-browser-image"
        class="input mono"
        aria-describedby="sandbox-help"
        placeholder="Office default"
        :value="sandbox?.browser_image ?? ''"
        @input="set('browser_image', $event)"
      />
      <p id="sandbox-help" class="muted small">
        Where code and commands of this position's workers run.
        <code>egress</code> lets that code reach the internet, your local network
        and, with bwrap, services on this machine, and so send project files
        there. The image, like a check's <code>image</code>, chooses what it runs
        in; <code>take_screenshot</code> runs in the browser image, which has
        Node.js and Chromium. Office default is what <code>config.yaml</code> says: no network,
        unless you set it. Saving needs an <code>admin</code> token.
        <span v-if="!sandbox"><br />Fix the YAML below to use these.</span>
      </p>
    </fieldset>
    <p v-if="sandbox?.network === 'egress'" class="note tone-warn small" role="status">
      <span>
        This position opens the network: code its workers run can reach the
        internet, your local network and, with bwrap, services on this machine.
      </span>
    </p>
    <textarea
      v-model="text"
      class="textarea mono source"
      spellcheck="false"
      aria-label="Template YAML"
    />
    <ErrorNote :error="error" />
    <div class="row">
      <span v-if="hired.length && id !== undefined" class="muted small grow">
        {{ hired.length }} hired as this position.
        <button class="button small" type="button" :disabled="busy" @click="reloadWorkers">
          <RotateCcw aria-hidden="true" />Move them to the saved version
        </button>
        <span v-if="reloaded">{{ reloaded }}</span>
      </span>
      <span v-else class="grow" />
      <button class="button ghost" type="button" :disabled="!changed" @click="text = loaded">Discard</button>
      <button class="button primary" type="button" :disabled="!changed || busy" @click="save">
        {{ id === undefined ? 'Create' : 'Save' }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.source { min-height: 420px; font-size: var(--size-code); line-height: 18px; }
.small { font-size: 12px; }
.sandbox { border: 1px solid var(--border); border-radius: var(--radius); padding: var(--space-2) var(--space-3) var(--space-3); margin: 0; display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--space-2) var(--space-3); align-items: center; min-width: 0; }
.sandbox legend { font-weight: 600; padding: 0 4px; }
.sandbox p { grid-column: 1 / -1; margin: 0; }
.note { margin: 0; }
.warnings { margin: 0; padding-left: 28px; display: block; }
</style>

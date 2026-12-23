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

/** The saved template opens the network. */
const online = computed(() => {
  const execution = detail.data.value?.position.config['execution'];
  return (execution as { network?: string } | undefined)?.network === 'egress';
});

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
      : `${moved} move${moved === 1 ? 's' : ''} to this version at the next turn.`;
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
    <p v-if="online" class="note tone-warn small" role="status">
      <span>
        This position opens the network: code its workers run can reach the
        internet and send project files there.
      </span>
    </p>
    <p class="muted small">
      Sandbox of this position's workers: <code>execution.network: egress</code>
      lets code they run reach the internet and send project files there, and
      <code>execution.image</code> (or a check's <code>image</code>) chooses what
      it runs in. Left out, <code>config.yaml</code> decides; it has no network
      unless you set it. Saving needs an <code>admin</code> token.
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
.warnings { margin: 0; padding-left: 28px; display: block; }
</style>

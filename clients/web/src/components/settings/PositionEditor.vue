<script setup lang="ts">
/**
 * A position template as a form, built from the daemon's own schema, or as
 * the YAML it is. The text is what is saved: the form changes the lines it
 * has to. Saving a shipped one makes your own copy in ~/.ai-office/positions;
 * workers already hired move to it with a reload.
 */
import { useCeoModel } from '@/api/settings';
import { modelSource } from '@/lib/model-source';
import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { RotateCcw } from '@lucide/vue';
import { computed, provide, reactive, ref, toRef, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useSnapshot } from '@/api/queries';
import { usePositionDetail, useSettingsSchema } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { forgetTemplate, templateOf } from '@/lib/drafts';
import { bare, editsOf, editTemplate, readTemplate, same, type Fields } from '@/lib/position-yaml';
import { fieldKind, shownFields, TEXT_ERRORS } from '@/lib/settings-form';
import ConfirmRisks from './ConfirmRisks.vue';
import SettingField from './SettingField.vue';

const props = defineProps<{ id?: string | undefined }>();
const emit = defineEmits<{ created: [id: string] }>();

const detail = usePositionDetail(() => props.id);
const snapshot = useSnapshot();
// What is typed outlasts the form, which goes with its page or panel
const own = templateOf(props.id);
const text = toRef(own, 'text');
const loaded = toRef(own, 'loaded');

const STARTER = `id: reviewer
name: Reviewer
description: Reviews the work of the team
system_prompt: |
  You review the work of your team: read what was made, check it against
  the task's definition of done, and say what to fix.
tools:
  allowed: [read_file, list_files, write_note, ask_worker]
`;

if (props.id === undefined && loaded.value === '') text.value = loaded.value = STARTER;

/** The file as it is now. */
const ceo = useCeoModel();
const current = computed(() => detail.data.value?.position.yaml);
watch(
  current,
  yaml => {
    // Taken over unless you are editing: the file changed elsewhere
    if (yaml !== undefined && (text.value === loaded.value || text.value === yaml)) {
      text.value = loaded.value = yaml;
    }
  },
  { immediate: true }
);

const schema = useSettingsSchema();
const definitions = computed(() => schema.data.value?.definitions ?? {});
/** Its short fields first, then each of the others by itself. */
const sections = computed(() => {
  const fields = shownFields(schema.data.value?.position?.properties ?? {});
  // Mustache in YAML, with fields of its own: that stays text
  const entries = Object.entries(fields).filter(([key]) => key !== 'messages');
  const short = (e: (typeof entries)[number]) =>
    ['text', 'number', 'boolean', 'choice'].includes(fieldKind(e[1], definitions.value).kind);
  return { short: entries.filter(short), rest: entries.filter(e => !short(e)) };
});

const asYaml = ref(false);
/** What the text says; undefined while it can't be read. */
const template = computed(() => readTemplate(text.value));
const formReady = computed(() => template.value !== undefined && sections.value.short.length > 0);
const messages = computed(() => Object.keys((template.value?.['messages'] as Fields | null) ?? {}));
const network = computed(
  () => (template.value?.['execution'] as Fields | null | undefined)?.['network']
);
/** What saving it opens, to agree to first. */
const risks = ref<{ path: string; message: string }[]>([]);

// The form edits this copy; what changes in it changes in the text, and
// the other way around
const draft = ref<Fields>({});
const uneditable = ref(false);
const takeOver = () => {
  if (template.value !== undefined) {
    draft.value = JSON.parse(JSON.stringify(template.value)) as Fields;
  }
};
watch(
  template,
  now => {
    if (now !== undefined && !same(bare(now), bare(draft.value))) takeOver();
  },
  { immediate: true }
);
watch(
  draft,
  now => {
    if (template.value === undefined) return;
    const edits = editsOf(bare(template.value), bare(now));
    if (edits.length === 0) return;
    const edited = editTemplate(text.value, edits);
    uneditable.value = edited === undefined;
    if (edited === undefined) takeOver();
    else text.value = edited;
  },
  { deep: true }
);

const { busy, error, run } = useAction();
const textErrors = reactive(new Map<string, string>());
provide(TEXT_ERRORS, textErrors);

const changed = computed(() => text.value !== loaded.value);
/** The file is no longer what you changed: saving would undo what was done to it. */
const overtaken = computed(
  () => changed.value && !busy.value && current.value !== undefined && current.value !== loaded.value
);
/** Save yours over it after all. */
const keepMine = () => (loaded.value = current.value ?? loaded.value);
const hired = computed(
  () =>
    snapshot.data.value?.workers.filter(
      w => w.position === props.id && w.status !== 'terminated'
    ) ?? []
);

const reloaded = ref<string | undefined>(undefined);

/** What the daemon finds wrong, by field. */
const problems = ref<Record<string, string>>({});
async function checked<T>(send: () => Promise<T>): Promise<T> {
  problems.value = {};
  try {
    return await send();
  } catch (e) {
    if (e instanceof ApiRequestError) {
      problems.value = Object.fromEntries(e.details.map(d => [d.path, d.message]));
    }
    throw e;
  }
}
function discard() {
  problems.value = {};
  uneditable.value = false;
  text.value = loaded.value = current.value ?? loaded.value;
}

/** Send a template; when it opens more, the user agrees first. */
async function agreedTo(send: () => Promise<void>): Promise<void> {
  try {
    await send();
  } catch (e) {
    if (!(e instanceof ApiRequestError && e.code === 'confirmation_required')) throw e;
    problems.value = {};
    risks.value = [...e.details];
  }
}

const waits = computed(() => detail.data.value?.position.ownNetworkWaits === true);
async function allowNetwork() {
  const position = detail.data.value?.position;
  if (position === undefined) return;
  await run(async () => {
    await api.postPositionsByIdOwnNetwork(position.id, { version: position.version });
  }, [keys.positions, keys.positionDetail(position.id)]);
}

/** The saved template has your yes. */
const allowed = computed(() => {
  const position = detail.data.value?.position;
  return position?.config.execution?.network === 'own_network' && !waits.value;
});
async function withdrawNetwork() {
  const position = detail.data.value?.position;
  if (position === undefined) return;
  await run(async () => {
    await api.deletePositionsByIdOwnNetwork(position.id);
  }, [keys.positions, keys.positionDetail(position.id)]);
}

async function save(agreed: string[] = []) {
  risks.value = [];
  const confirm = agreed.length === 0 ? {} : { confirm: agreed.join(',') };
  reloaded.value = undefined;
  if (props.id === undefined) {
    let created = '';
    const ok = await run(async () => {
      await agreedTo(async () => {
        created = (await checked(() => api.postPositions({ yaml: text.value }, confirm))).id;
      });
    }, [keys.positions]);
    if (ok && created !== '') {
      forgetTemplate();
      emit('created', created);
    }
    return;
  }
  const id = props.id;
  const sent = text.value;
  await run(async () => {
    await agreedTo(async () => {
      await checked(() => api.putPositionsById(id, { yaml: sent }, confirm, { ifMatch: detail.data.value?.etag }));
      // Also when the form was closed meanwhile; what was typed since is still to save
      loaded.value = sent;
    });
  }, [keys.positions, keys.positionDetail(id)]);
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
      <span>Model: {{ modelSource(detail.data.value.position, ceo.data.value?.ceo) }}.</span>{{ ' ' }}
      <code>{{ detail.data.value.position.file }}</code>
      <template v-if="detail.data.value.position.level === 'builtin'">
        — shipped with the office; saving makes your own copy.
      </template>
    </p>
    <p v-else-if="id === undefined" class="muted small">
      Saved in <code>positions</code> in the office's folder; its <code>id</code> names it.
    </p>
    <ul v-if="detail.data.value?.position.warnings.length" class="note tone-warn warnings">
      <li v-for="w in detail.data.value.position.warnings" :key="w">{{ w }}</li>
    </ul>
    <ErrorNote :error="detail.error.value" />
    <ErrorNote :error="schema.error.value" />
    <div class="segmented as" role="group" aria-label="Edit as">
      <button type="button" :aria-pressed="!asYaml" @click="asYaml = false">Form</button>
      <button type="button" :aria-pressed="asYaml" @click="asYaml = true">YAML</button>
    </div>
    <p v-if="network === 'egress'" class="note tone-warn small" role="status">
      <span>
        This position opens the internet: code its workers run can reach it, but
        not your own network or this machine.
      </span>
    </p>
    <div v-else-if="network === 'own_network'" class="note tone-warn small" role="status">
      <span class="grow">
        Code its workers run can reach the internet, your own network and, with
        bwrap, services on this machine.
        <template v-if="waits">You have not allowed that yet, so nothing with a network runs.</template>
      </span>
      <button v-if="waits && !changed" class="button small" type="button" :disabled="busy" @click="allowNetwork">
        Allow it
      </button>
      <button v-else-if="allowed && !changed" class="button small" type="button" :disabled="busy" @click="withdrawNetwork">
        Take back your yes
      </button>
    </div>
    <ConfirmRisks :risks="risks" @agree="save(risks.map(r => r.path))" @cancel="risks = []" />
    <p v-if="uneditable" class="note tone-warn small" role="status">
      <span>The form can't make that change in this file. Make it in the YAML.</span>
    </p>
    <div v-if="overtaken" class="note tone-warn small" role="status">
      <span class="grow">
        This template changed elsewhere after you began editing. Discard your
        changes to get that version, or keep yours to save them over it.
      </span>
      <button class="button small" type="button" @click="keepMine">Keep mine</button>
    </div>
    <textarea
      v-if="asYaml"
      v-model="text"
      class="textarea mono source"
      spellcheck="false"
      aria-label="Template YAML"
    />
    <div v-else-if="formReady" class="stack-3 form">
      <div class="stack">
        <SettingField
          v-for="[key, s] in sections.short"
          :key="key"
          :name="key"
          :path="key"
          :schema="s"
          :definitions="definitions"
          :holder="draft"
          :file-only="[]"
          :restart-only="[]"
          :problems="problems"
          :locked="key === 'id' && id !== undefined"
        />
      </div>
      <SettingField
        v-for="[key, s] in sections.rest"
        :key="key"
        :name="key"
        :path="key"
        :schema="s"
        :definitions="definitions"
        :holder="draft"
        :file-only="[]"
        :restart-only="[]"
        :problems="problems"
      />
      <p v-if="messages.length" class="muted small">
        It has message templates of its own ({{ messages.join(', ') }}): change them in the YAML.
      </p>
    </div>
    <p v-else-if="schema.isLoading.value || (detail.isLoading.value && id !== undefined)" class="muted">Loading…</p>
    <p v-else-if="template === undefined" class="note tone-warn">
      <span>This can't be read as a template, so there is no form for it. Mend it in the YAML.</span>
    </p>
    <p v-else-if="!schema.error.value" class="muted">This daemon has no form for templates. Edit the YAML.</p>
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
      <button class="button ghost" type="button" :disabled="!changed" @click="discard">Discard</button>
      <button class="button primary" type="button" :disabled="!changed || overtaken || busy || textErrors.size > 0" @click="save()">
        {{ id === undefined ? 'Create' : 'Save' }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.source { min-height: 420px; font-size: var(--size-code); line-height: 18px; }
.small { font-size: 12px; }
.as { align-self: flex-start; justify-self: start; }
.form :deep(.setting.wide > .name) { font-weight: 600; }
.note { margin: 0; }
.warnings { margin: 0; padding-left: 28px; display: block; }
</style>

<script setup lang="ts">
/**
 * config.yaml as a form, built from the daemon's own schema. Saved as one
 * change: checked as a whole, written with its comments kept, and applied
 * at once where the office can; the rest waits for a restart.
 */
import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { RotateCw, Save, Undo2 } from '@lucide/vue';
import { computed, onBeforeUnmount, onUnmounted, provide, ref, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useSettings, useSettingsSchema } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { settingsDraft } from '@/lib/drafts';
import {
  applyMergePatch,
  changedPaths,
  fieldKind,
  humanize,
  mergePatch,
  prune,
  shownFields,
  TEXT_ERRORS,
  type JsonSchema,
} from '@/lib/settings-form';
import ConfirmRisks from './ConfirmRisks.vue';
import NamesSettings from './NamesSettings.vue';
import RestartButtons from './RestartButtons.vue';
import SettingField from './SettingField.vue';

const settings = useSettings();
const schema = useSettingsSchema();

// What is typed outlasts the form, which goes with its page or panel
const { draft, saved, texts: textErrors } = settingsDraft;

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const patch = computed(() => mergePatch(prune(saved.value), prune(draft.value)));

/** Set when settings changed elsewhere while you were editing. */
const rebased = ref(false);

watch(
  () => settings.data.value?.view.settings,
  next => {
    if (next === undefined) return;
    // A change from elsewhere is taken over; your edits stay on top of it.
    // The draft is never kept as it was: saving it would put back the
    // values that changed elsewhere, past If-Match
    const mine = patch.value;
    if (JSON.stringify(prune(next)) !== JSON.stringify(prune(saved.value))) {
      if (mine !== undefined) rebased.value = true;
      // It was typed over what is no longer there
      textErrors.clear();
    }
    draft.value = (
      mine === undefined ? clone(next) : applyMergePatch(clone(next), clone(mine))
    ) as Record<string, unknown>;
    saved.value = clone(next) as Record<string, unknown>;
  },
  { immediate: true }
);

provide(TEXT_ERRORS, textErrors);
// Each field takes its own out as it goes, as a removed row must; here all go
let unfinished: [string, string][] = [];
onBeforeUnmount(() => (unfinished = [...textErrors]));
onUnmounted(() => unfinished.forEach(([path, text]) => textErrors.set(path, text)));
const changes = computed(() => changedPaths(patch.value));

const view = computed(() => settings.data.value?.view);
const definitions = computed(() => schema.data.value?.definitions ?? {});

/** Top-level settings: the plain ones first, as "General", then the groups. */
const sections = computed(() => {
  const properties = shownFields(
    (schema.data.value?.settings.properties ?? {}) as Record<string, JsonSchema>
  );
  // The daemon's own list, and what you put in its models folder
  const own = view.value?.localModels ?? [];
  const model = properties['embedding_model'];
  if (model !== undefined && own.length > 0) {
    properties['embedding_model'] = { ...model, examples: [...(model.examples ?? []), ...own] };
  }
  const entries = Object.entries(properties);
  const isGroup = ([, s]: [string, JsonSchema]) =>
    fieldKind(s, definitions.value).kind === 'group';
  return {
    general: entries.filter(e => !isGroup(e)),
    groups: entries.filter(isGroup),
  };
});

const problems = ref<Record<string, string>>({});
const { busy, error, run } = useAction();

/** What the change opens, to agree to before it is saved. */
const risks = ref<{ path: string; message: string }[]>([]);

async function save(agreed: string[] = []) {
  risks.value = [];
  problems.value = {};
  const body = patch.value;
  if (body === undefined || textErrors.size > 0) return;
  const ok = await run(async () => {
    try {
      await api.patchSettings(
        body as never,
        agreed.length === 0 ? {} : { confirm: agreed.join(',') },
        { ifMatch: settings.data.value?.etag }
      );
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === 'confirmation_required') {
        risks.value = [...e.details];
        return;
      }
      if (e instanceof ApiRequestError) {
        problems.value = Object.fromEntries(e.details.map(d => [d.path, d.message]));
      }
      throw e;
    }
  }, [keys.settings]);
  if (ok && risks.value.length === 0) {
    saved.value = clone(draft.value);
    rebased.value = false;
  }
}

function discard() {
  problems.value = {};
  rebased.value = false;
  draft.value = clone(saved.value);
}
</script>

<template>
  <div class="stack-3 tab-panel">
    <ErrorNote :error="settings.error.value" />
    <ErrorNote :error="schema.error.value" />

    <div v-if="view?.restart.needed" class="note tone-warn restart" role="status">
      <RotateCw aria-hidden="true" />
      <div class="grow">
        <b>Saved, but not running yet:</b>
        {{ view.restart.keys.map(humanize).join(', ') }}. These are read when the
        office starts.
        <p v-if="view.restart.keys.includes('server')" class="trial-hint">
          You then have two minutes to sign in again and keep the new server
          settings, so have your token at hand. Otherwise the previous ones
          come back. This page follows a new port by itself only on the same
          machine, when its server was started without <code>--daemon</code>.
        </p>
      </div>
      <RestartButtons />
    </div>

    <p class="muted">
      Saved to <code>~/.ai-office/config/config.yaml</code>, comments kept. Most
      settings apply at once, from the next turn on. Those marked
      <span class="badge tone-warn">restart</span> wait for one. What gives
      workers or others more reach, you confirm first.
    </p>

    <form v-if="view && schema.data.value" class="stack-3" @submit.prevent="save()">
      <section class="panel stack">
        <header><h2>General</h2></header>
        <SettingField
          v-for="[key, s] in sections.general"
          :key="key"
          :name="key"
          :path="key"
          :schema="s"
          :definitions="definitions"
          :holder="draft"
          :file-only="view.fileOnly"
          :restart-only="view.restartOnly"
          :problems="problems"
        />
      </section>
      <section v-for="[key, s] in sections.groups" :key="key" class="panel stack">
        <SettingField
          :name="key"
          :path="key"
          :schema="s"
          :definitions="definitions"
          :holder="draft"
          :file-only="view.fileOnly"
          :restart-only="view.restartOnly"
          :problems="problems"
        />
      </section>

      <div class="savebar panel row">
        <span class="grow muted">
          {{
            changes.length === 0
              ? 'No changes.'
              : `${changes.length} change${changes.length === 1 ? '' : 's'}: ${changes.join(', ')}`
          }}
          <template v-if="rebased && changes.length">
            <br />The settings changed elsewhere meanwhile; your changes are kept on top.
          </template>
          <template v-if="textErrors.size">
            <br /><span class="tone-danger">Not valid yet: {{ [...textErrors.keys()].join(', ') }}.</span>
          </template>
        </span>
        <ErrorNote :error="error" />
        <button class="button ghost" type="button" :disabled="!changes.length && textErrors.size === 0" @click="discard">
          <Undo2 aria-hidden="true" />Discard
        </button>
        <button class="button primary" type="submit" :disabled="!changes.length || busy || textErrors.size > 0">
          <Save aria-hidden="true" />Save
        </button>
      </div>
    </form>
    <ConfirmRisks
      :risks="risks"
      @agree="save(risks.map(r => r.path))"
      @cancel="risks = []"
    />
    <NamesSettings v-if="view" />
    <p v-if="settings.isLoading.value || schema.isLoading.value" class="muted">Loading…</p>
  </div>
</template>

<style scoped>
.restart { align-items: center; }
.trial-hint { margin: 4px 0 0; }
.savebar { position: sticky; bottom: var(--space-3); z-index: 5; }
.panel :deep(.group) { border: 0; padding: 0; }
.panel > :deep(.group) > legend { font-family: var(--font-display); font-size: var(--size-h2); line-height: 26px; padding: 0 0 var(--space-2); }
</style>

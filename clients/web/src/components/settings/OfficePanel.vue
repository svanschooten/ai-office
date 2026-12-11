<script setup lang="ts">
/**
 * config.yaml as a form, built from the daemon's own schema. Saved as one
 * change: checked as a whole, written with its comments kept, and applied
 * at once where the office can; the rest waits for a restart.
 */
import { ApiRequestError } from '@ai-office/contract';
import { RotateCw, Save, Undo2 } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { live, restartAsked } from '@/api/live';
import { useSettings, useSettingsSchema } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import {
  changedPaths,
  fieldKind,
  humanize,
  mergePatch,
  prune,
  type JsonSchema,
} from '@/lib/settings-form';
import SettingField from './SettingField.vue';

const settings = useSettings();
const schema = useSettingsSchema();

const draft = ref<Record<string, unknown>>({});
const saved = ref<Record<string, unknown>>({});

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

watch(
  () => settings.data.value?.view.settings,
  next => {
    if (next === undefined) return;
    // A change from elsewhere is taken over unless you are editing
    if (patch.value === undefined) draft.value = clone(next) as Record<string, unknown>;
    saved.value = clone(next) as Record<string, unknown>;
  },
  { immediate: true }
);

const patch = computed(() => mergePatch(prune(saved.value), prune(draft.value)));
const changes = computed(() => changedPaths(patch.value));

const view = computed(() => settings.data.value?.view);
const definitions = computed(() => schema.data.value?.definitions ?? {});

/** Top-level settings: the plain ones first, as "General", then the groups. */
const sections = computed(() => {
  const properties = (schema.data.value?.settings.properties ?? {}) as Record<string, JsonSchema>;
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

async function save() {
  problems.value = {};
  const body = patch.value;
  if (body === undefined) return;
  const ok = await run(async () => {
    try {
      await api.patchSettings(body as never, { ifMatch: settings.data.value?.etag });
    } catch (e) {
      if (e instanceof ApiRequestError) {
        problems.value = Object.fromEntries(e.details.map(d => [d.path, d.message]));
      }
      throw e;
    }
  }, [keys.settings]);
  if (ok) saved.value = clone(draft.value);
}

function discard() {
  problems.value = {};
  draft.value = clone(saved.value);
}

const restarting = useAction();
function restart(when: 'quiet' | 'now') {
  void restarting.run(async () => {
    await api.postOfficeRestart({ when });
    restartAsked(when);
  });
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
      </div>
      <template v-if="!live.restarting">
        <button class="button small" type="button" :disabled="restarting.busy.value" @click="restart('quiet')">
          Restart when idle
        </button>
        <button class="button small danger" type="button" :disabled="restarting.busy.value" @click="restart('now')">
          Restart now
        </button>
      </template>
      <span v-else class="muted">Restarting…</span>
    </div>
    <ErrorNote :error="restarting.error.value" />

    <p class="muted">
      Saved to <code>~/.ai-office/config/config.yaml</code>, comments kept. Most
      settings apply at once, from the next turn on. Those marked
      <span class="badge tone-warn">restart</span> wait for one;
      <span class="badge tone-muted">file only</span> settings decide what the
      office exposes and what its agents can reach, so only the file changes them.
    </p>

    <form v-if="view && schema.data.value" class="stack-3" @submit.prevent="save">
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
        </span>
        <ErrorNote :error="error" />
        <button class="button ghost" type="button" :disabled="!changes.length" @click="discard">
          <Undo2 aria-hidden="true" />Discard
        </button>
        <button class="button primary" type="submit" :disabled="!changes.length || busy">
          <Save aria-hidden="true" />Save
        </button>
      </div>
    </form>
    <p v-else-if="settings.isLoading.value || schema.isLoading.value" class="muted">Loading…</p>
  </div>
</template>

<style scoped>
.restart { align-items: center; }
.savebar { position: sticky; bottom: var(--space-3); z-index: 5; }
.panel :deep(.group) { border: 0; padding: 0; }
.panel > :deep(.group) > legend { font-family: var(--font-display); font-size: var(--size-h2); line-height: 26px; padding: 0 0 var(--space-2); }
</style>

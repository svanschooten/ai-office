<script setup lang="ts">
/** Backups of the office, as `ai-office backup` has them: where, which are kept, make one and look in one. */
import { ApiRequestError, type CheckedBackup, type MadeBackup } from '@svanschooten/ai-office-contract';
import { Archive, Save } from '@lucide/vue';
import { computed, reactive, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useBackups, useSettings } from '@/api/settings';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import ConfirmRisks from '@/components/settings/ConfirmRisks.vue';
import { useAction } from '@/lib/action';
import { visibleLine } from '@/lib/connections';
import { dateTime } from '@/lib/format';

const admin = may('admin');
const settings = useSettings(admin);
const backups = useBackups(admin);
const saved = computed(() => settings.data.value?.view.settings.backups);

const PERIODS = ['days', 'weeks', 'months', 'years'] as const;
const form = reactive({ folder: '', keep: 'spread', last: 7, days: 7, weeks: 0, months: 12, years: 10 });
const fill = () => saved.value && Object.assign(form, { ...saved.value, folder: saved.value.folder ?? '' });
// What was typed stays when something else is saved meanwhile
watch(() => JSON.stringify(saved.value), fill, { immediate: true });

const body = computed(() => {
  const { folder, keep, last, days, weeks, months, years } = form;
  return {
    folder: folder.trim(),
    keep: keep as 'spread' | 'last' | 'custom',
    ...(keep === 'last' ? { last } : {}),
    ...(keep === 'custom' ? { days, weeks, months, years } : {}),
  };
});
const changed = computed(() =>
  Object.entries(body.value).some(([key, value]) => value !== (saved.value?.[key as keyof typeof body.value] ?? ''))
);
const on = computed(() => saved.value?.folder !== undefined);

const saving = useAction();
const risks = ref<{ path: string; message: string }[]>([]);
async function save(agreed: string[] = []) {
  risks.value = [];
  await saving.run(async () => {
    try {
      await api.patchSettings(
        { backups: body.value },
        agreed.length === 0 ? {} : { confirm: agreed.join(',') },
        { ifMatch: settings.data.value?.etag }
      );
    } catch (e) {
      if (!(e instanceof ApiRequestError) || e.code !== 'confirmation_required') throw e;
      risks.value = [...e.details];
    }
  }, [keys.settings, keys.backups]);
}

const turnOff = async () => {
  await api.patchSettings({ backups: { folder: null } });
  await saving.run(async () => undefined, [keys.settings, keys.backups]);
};

const working = useAction();
const making = ref(false);
/** The one last made or looked in. */
const looked = ref<CheckedBackup>();
const removed = ref<MadeBackup['removed']>([]);
// Its name says nothing in another folder, nor does the command to restore it
watch(() => saved.value?.folder, () => (looked.value = undefined));
const LONG = { timeoutMs: 5 * 60_000 };
async function make() {
  making.value = true;
  looked.value = undefined;
  await working.run(async () => {
    const made = await api.postBackups(LONG);
    looked.value = made;
    removed.value = made.removed;
  }, [keys.backups]);
  making.value = false;
}
async function check(name: string) {
  looked.value = undefined;
  removed.value = [];
  await working.run(async () => (looked.value = await api.postBackupsCheck({ name }, LONG)));
}

const size = (bytes: number) => (bytes < 1e6 ? `${Math.ceil(bytes / 1000)} kB` : `${(bytes / 1e6).toFixed(1)} MB`);

const FEW = 5;
const all = ref(false);
const items = computed(() => backups.data.value?.items ?? []);
const shown = computed(() => (all.value ? items.value : items.value.slice(0, FEW)));
</script>

<template>
  <section v-if="admin" class="panel stack-3" aria-labelledby="backups-title">
    <header class="row">
      <h2 id="backups-title" class="grow">Backups</h2>
      <span v-if="saved" class="badge" :class="on ? 'tone-ok' : 'tone-muted'">{{ on ? 'Each day' : 'Off' }}</span>
      <button v-if="on" class="button" type="button" :disabled="working.busy.value" @click="make">
        <Archive aria-hidden="true" />{{ making ? 'Making one…' : 'Make one now' }}
      </button>
    </header>
    <p class="muted">
      With a folder for them, the office makes a backup each day while it runs, and checks it. It holds your
      conversations and the text of all projects, but <b>never your keys</b>: keep those in a password manager, such
      as KeePass. The project folders themselves are not in it either.
    </p>
    <ErrorNote :error="settings.error.value" />

    <form v-if="saved" class="stack-3" @submit.prevent="save()">
      <label class="field">
        <span class="label">Folder</span>
        <input v-model="form.folder" class="input mono" required placeholder="/mnt/backup/ai-office" spellcheck="false" />
        <span class="hint">
          One that is there already on the office's computer, best on another disk or in a cloud drive's folder.
        </span>
      </label>
      <div class="row rule">
        <label class="field">
          <span class="label">Keep</span>
          <select v-model="form.keep" class="select">
            <option value="spread">7 days, 12 months, and each year</option>
            <option value="last">The newest ones</option>
            <option value="custom">My own numbers</option>
          </select>
        </label>
        <label v-if="form.keep === 'last'" class="field number">
          <span class="label">How many</span>
          <input v-model.number="form.last" class="input" type="number" min="1" required />
        </label>
        <template v-if="form.keep === 'custom'">
          <label v-for="period in PERIODS" :key="period" class="field number">
            <span class="label">{{ period }}</span>
            <input v-model.number="form[period]" class="input" type="number" min="0" required />
          </label>
        </template>
      </div>
      <ErrorNote :error="saving.error.value" />
      <div class="row">
        <span class="grow" />
        <ActionDialog
          v-if="on"
          label="Turn off"
          title="Turn backups off?"
          description="The office makes no more of them. Those you have stay where they are."
          confirm="Turn off"
          :action="turnOff"
        />
        <button class="button primary" type="submit" :disabled="!changed || saving.busy.value || form.folder.trim() === ''">
          <Save aria-hidden="true" />{{ on ? 'Save' : 'Turn on' }}
        </button>
      </div>
    </form>

    <template v-if="on">
      <ErrorNote :error="backups.error.value" />
      <p v-if="backups.data.value && items.length === 0" class="empty">There are no backups in this folder yet.</p>
      <div v-else-if="items.length" class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>Made</th><th>Size</th><th><span class="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            <tr v-for="item in shown" :key="item.name">
              <td>
                {{ dateTime(item.madeAt) }}
                <span v-if="!item.own" class="badge tone-muted">of another office</span>
              </td>
              <td>{{ size(item.bytes) }}</td>
              <td class="num">
                <button
                  class="button small"
                  type="button"
                  :disabled="working.busy.value"
                  :aria-label="`Check the one of ${dateTime(item.madeAt)}`"
                  @click="check(item.name)"
                >
                  Check
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <button v-if="items.length > FEW" type="button" class="button small ghost fold" :aria-expanded="all" @click="all = !all">
        {{ all ? 'Show fewer' : `Show all ${items.length}` }}
      </button>
    </template>
    <ErrorNote :error="working.error.value" />

    <div v-if="looked" class="note looked" :class="looked.usable ? 'tone-ok' : 'tone-warn'" role="status">
      <p>
        <b>The backup of {{ dateTime(looked.madeAt) }} is whole.</b>
        It has the database and {{ looked.files }} files of the office, by version {{ visibleLine(looked.office) }}.
        <template v-if="!looked.usable">That version is newer than this office, which can't open it.</template>
        <template v-if="removed.length">Older ones that were not to be kept are gone: {{ removed.length }}.</template>
      </p>
      <template v-if="looked.keys.length">
        <p>Keys that are not in it, to enter again after a restore:</p>
        <ul><li v-for="key in looked.keys" :key="key">{{ visibleLine(key) }}</li></ul>
      </template>
      <template v-if="looked.projects.length">
        <p>Folders that are not in it:</p>
        <ul>
          <li v-for="(p, i) in looked.projects" :key="i">
            {{ visibleLine(p.name ?? 'No name') }}: <span class="mono">{{ visibleLine(p.folder) }}</span>
          </li>
        </ul>
      </template>
      <template v-if="looked.usable">
        <p>To go back to it, stop the office, then run this on its own computer:</p>
        <pre class="mono command">ai-office stop
ai-office backup restore {{ looked.name }}</pre>
      </template>
    </div>
    <ConfirmRisks :risks="risks" @agree="save(risks.map(r => r.path))" @cancel="risks = []" />
  </section>
</template>

<style scoped>
.rule { flex-wrap: wrap; align-items: end; }
.number { width: 96px; }
.fold { justify-self: start; }
.looked { display: grid; gap: var(--space-2); overflow-wrap: anywhere; }
.looked p, .looked ul { margin: 0; }
.looked ul { padding-left: var(--space-4); }
.command { margin: 0; white-space: pre-wrap; user-select: all; }
</style>

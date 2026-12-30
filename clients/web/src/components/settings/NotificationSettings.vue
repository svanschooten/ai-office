<script setup lang="ts">
/**
 * What you are told of while you look elsewhere, and how: a switch and a test
 * for each. The switches are the office's; popups are allowed per browser.
 */
import type { Notifications } from '@svanschooten/ai-office-contract';
import { BellRing, Play } from '@lucide/vue';
import { computed, onMounted, reactive, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useNotifications } from '@/api/queries';
import { useSettingsSchema } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import PhoneSwitch from './PhoneSwitch.vue';
import { useAction } from '@/lib/action';
import {
  allowPopups,
  playSound,
  POPUP_REASONS,
  popupState,
  readPopupState,
  showPopup,
  tell,
  testTitle,
  type Told,
} from '@/lib/notifier';
import { useToldByWorker } from '@/lib/notifications';
import { humanize, resolve, type JsonSchema } from '@/lib/settings-form';

type Group = 'kinds' | 'ways';
type Way = keyof Notifications['ways'];

const query = useNotifications();
const schema = useSettingsSchema();
const byWorker = useToldByWorker();
const { busy, error, run } = useAction();
onMounted(readPopupState);

const GROUPS: readonly { id: Group; title: string }[] = [
  { id: 'kinds', title: 'What to tell you' },
  { id: 'ways', title: 'How to tell you' },
];

const groups = computed(() => {
  const definitions = schema.data.value?.definitions ?? {};
  const fields = (s: JsonSchema | undefined) => resolve(s ?? {}, definitions).properties ?? {};
  const section = fields(fields(schema.data.value?.settings)['notifications']);
  const now = query.data.value;
  if (now === undefined) return [];
  return GROUPS.map(({ id, title }) => ({
    id,
    title,
    rows: Object.entries(now[id]).map(([name, on]) => {
      const about = resolve(fields(section[id])[name] ?? {}, definitions);
      return { name, on, description: about.description, example: about['x-example'] };
    }),
  }));
});

const toggle = (group: Group, name: string, on: boolean) =>
  run(() => api.patchSettings({ notifications: { [group]: { [name]: on } } }), [keys.notifications, keys.settings]);

/** What became of the last test of each. */
const results = reactive<Record<string, Told>>({});
const trying = ref(false);

const TESTS: Record<Way, () => Told | Promise<Told>> = {
  popup: async () => {
    // The browser asks after this click, if it didn't yet
    await allowPopups();
    return showPopup('Test: this is a popup', { silent: true });
  },
  sound: playSound,
  title: testTitle,
};

async function test(group: Group, name: string, example: string | undefined) {
  trying.value = true;
  try {
    if (group === 'ways') {
      results[name] = await TESTS[name as Way]();
      return;
    }
    // As the real one would come, in the ways that are on
    const { popup, sound, title } = query.data.value!.ways;
    if (popup) await allowPopups();
    if (title) testTitle();
    await tell(`Test: ${example ?? humanize(name)}`, { popup, sound });
    const ways = [popup && popupState.value === 'granted' && 'popup', sound && 'sound', title && 'title'].filter(Boolean);
    results[name] =
      ways.length > 0
        ? { ok: true, how: `Told by: ${ways.join(', ')}.` }
        : { ok: false, why: popup ? 'Popups are not allowed in this browser, and the other ways are off.' : 'Every way is off.' };
  } finally {
    trying.value = false;
  }
}
</script>

<template>
  <div class="stack-3">
    <p class="muted">
      You are told while a page of the office is open, also in the background. A notification names the project and what
      is asked, not what is in it.
    </p>
    <p v-if="popupState === 'phone' && !byWorker" class="muted">{{ POPUP_REASONS.phone }}</p>
    <div v-else-if="popupState !== 'granted' && !byWorker" class="note tone-warn row" role="status">
      <span class="grow">{{ POPUP_REASONS[popupState] }}</span>
      <button v-if="popupState === 'ask'" type="button" class="button primary small" @click="allowPopups()">
        <BellRing aria-hidden="true" />Allow popups
      </button>
    </div>
    <p v-else-if="popupState === 'granted'" class="muted">This browser may show popups for this page.</p>

    <PhoneSwitch />
    <ErrorNote :error="query.error.value ?? error" />
    <fieldset v-for="group in groups" :key="group.id" class="group">
      <legend>{{ group.title }}</legend>
      <div v-for="row in group.rows" :key="row.name" class="item">
        <label class="row">
          <input
            type="checkbox"
            :checked="row.on"
            :disabled="busy || !may('admin')"
            @change="toggle(group.id, row.name, !row.on)"
          />
          <b>{{ humanize(row.name) }}</b>
        </label>
        <button
          type="button"
          class="button small ghost"
          :disabled="trying"
          :aria-label="`Test ${row.name}`"
          @click="test(group.id, row.name, row.example)"
        >
          <Play aria-hidden="true" />Test
        </button>
        <p v-if="row.description" class="muted about">{{ row.description }}</p>
        <p v-if="results[row.name]" class="about" :class="results[row.name]!.ok ? 'tone-ok' : 'tone-danger'" role="status">
          {{ results[row.name]!.ok ? (results[row.name] as { how: string }).how : (results[row.name] as { why: string }).why }}
        </p>
      </div>
    </fieldset>
    <p class="muted">
      The switches hold for every browser, and for <code>ai-office inbox --watch --notify</code> in a terminal. A phone that is told with this page
      closed follows <i>What to tell you</i>; its own settings are for how.
      <template v-if="!may('admin')">Changing them needs a token with the admin scope.</template>
    </p>
  </div>
</template>

<style scoped>
.group { border: 0; padding: 0; margin: 0; display: grid; gap: var(--space-2); }
.group legend { font-weight: 600; padding: 0 0 var(--space-2); }
.item { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: var(--space-2); }
.about { grid-column: 1; margin: 0 0 0 24px; font-size: 12px; }
</style>

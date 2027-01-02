<script setup lang="ts">
/**
 * What you are told of while you look elsewhere, and how: a choice and a test
 * for each kind. The choices are the office's; popups are allowed per browser.
 */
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
  CHOICES,
  choicesOf,
  POPUP_REASONS,
  popsUp,
  popupState,
  readPopupState,
  sounds,
  tell,
  type Choice,
  type Kind,
} from '@/lib/notifier';
import { useToldByWorker } from '@/lib/notifications';
import { humanize, resolve, type JsonSchema } from '@/lib/settings-form';

const query = useNotifications();
const schema = useSettingsSchema();
const byWorker = useToldByWorker();
const { busy, error, run } = useAction();
onMounted(readPopupState);

const rows = computed(() => {
  const definitions = schema.data.value?.definitions ?? {};
  const fields = (s: JsonSchema | undefined) => resolve(s ?? {}, definitions).properties ?? {};
  const about = fields(fields(fields(schema.data.value?.settings)['notifications'])['kinds']);
  const now = query.data.value;
  if (now === undefined) return [];
  return Object.entries(choicesOf(now)).map(([kind, choice]) => {
    const { description, 'x-example': example } = resolve(about[kind] ?? {}, definitions);
    return { kind: kind as Kind, choice, description, example };
  });
});

function choose(kind: Kind, choice: Choice) {
  // Not disabled while it saves: that would take the keyboard's place away
  if (busy.value) return;
  delete results[kind];
  void run(() => api.patchSettings({ notifications: { kinds: { [kind]: choice } } }), [keys.notifications, keys.settings]);
}

/** What became of the last test of each. */
const results = reactive<Record<string, { ok: boolean; says: string }>>({});
const trying = ref(false);

async function test(kind: Kind, choice: Choice, example: string | undefined) {
  if (trying.value) return;
  if (choice === 'none') {
    results[kind] = { ok: true, says: 'Set to none: no popup or sound. It still counts in the title of the tab.' };
    return;
  }
  trying.value = true;
  delete results[kind];
  try {
    // The browser asks after this click, if it didn't yet
    if (popsUp(choice)) await allowPopups();
    const { popup, sound } = await tell(`Test: ${example ?? humanize(kind)}`, {
      popup: popsUp(choice),
      sound: sounds(choice),
    });
    const why = [popup, sound].flatMap(told => (told?.ok === false ? [told.why] : []));
    const ways = [popup?.ok && 'popup', sound?.ok && 'sound'].filter(Boolean);
    const told = ways.length > 0 ? [`Told by: ${ways.join(' and ')}.`] : [];
    results[kind] = { ok: why.length === 0, says: [...told, ...why].join(' ') };
  } finally {
    trying.value = false;
  }
}
</script>

<template>
  <div class="stack-3">
    <p class="muted">
      You are told while a page of the office is open, also in the background. A notification names the project and what
      is asked, not what is in it. The title of the tab always says how many wait, of every kind.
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
    <fieldset class="group">
      <legend>What to tell you, and how</legend>
      <p class="muted intro">
        <b>All</b> is a popup and a sound. <b>None</b> is no popup, no sound and nothing on a phone; it still counts in the
        title. A popup alone asks to be silent; some browsers and computers play a sound of
        their own all the same.
      </p>
      <div v-for="row in rows" :key="row.kind" class="item">
        <b>{{ humanize(row.kind) }}</b>
        <p v-if="row.description" :id="`about-${row.kind}`" class="muted about">{{ row.description }}</p>
        <div class="controls">
          <div
            class="segmented"
            role="group"
            :aria-label="humanize(row.kind)"
            :aria-describedby="row.description ? `about-${row.kind}` : undefined"
          >
            <button
              v-for="choice in CHOICES"
              :key="choice"
              type="button"
              :aria-pressed="row.choice === choice"
              :disabled="!may('admin')"
              @click="choose(row.kind, choice)"
            >
              {{ humanize(choice) }}
            </button>
          </div>
          <button
            type="button"
            class="button small ghost"
            :aria-label="`Test ${row.kind}`"
            @click="test(row.kind, row.choice, row.example)"
          >
            <Play aria-hidden="true" />Test
          </button>
        </div>
        <p v-if="results[row.kind]" class="about" :class="results[row.kind]!.ok ? 'tone-ok' : 'tone-danger'" role="status">
          {{ results[row.kind]!.says }}
        </p>
      </div>
    </fieldset>
    <p class="muted">
      The choices hold for every browser, and for <code>ai-office inbox --watch --notify</code> in a terminal. A phone
      that is told with this page closed is told of each kind that isn't on <i>none</i>; its own settings say whether it
      makes a sound or shows a popup.
      <template v-if="!may('admin')">Changing them needs a token with the admin scope.</template>
    </p>
  </div>
</template>

<style scoped>
.group { border: 0; padding: 0; margin: 0; display: grid; gap: var(--space-3); min-width: 0; }
.group legend { font-weight: 600; padding: 0 0 var(--space-2); }
.intro, .about { margin: 0; font-size: 12px; }
.item { display: grid; gap: var(--space-1); }
.controls { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
</style>

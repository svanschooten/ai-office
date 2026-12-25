<script setup lang="ts">
/** The names new workers get, one per line. */
import { Save, Undo2 } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useNames } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';

const current = useNames();
const { busy, error, run } = useAction();

const text = ref('');
const saved = ref('');
const changed = computed(() => text.value !== saved.value);
watch(
  () => current.data.value?.names,
  names => {
    if (names === undefined) return;
    const next = names.join('\n');
    // What you typed stays when the list changes elsewhere
    if (!changed.value) text.value = next;
    saved.value = next;
  },
  { immediate: true }
);

const names = computed(() =>
  text.value
    .split('\n')
    .map(name => name.trim())
    .filter(name => name !== '')
);

async function save() {
  const sent = text.value;
  const ok = await run(
    () => api.putSettingsNames({ names: names.value }, { ifMatch: current.data.value?.etag }),
    [keys.names]
  );
  // As the daemon has them, unless you typed on
  if (ok && text.value === sent) text.value = saved.value;
}
</script>

<template>
  <form v-if="current.data.value" class="panel stack" @submit.prevent="save">
    <header><h2>Names of workers</h2></header>
    <label class="muted" for="worker-names">
      New workers get these in order, one per line. Workers you have keep theirs.
    </label>
    <textarea id="worker-names" v-model="text" class="textarea" rows="6" spellcheck="false" />
    <ErrorNote :error="error" />
    <div class="row">
      <span class="grow muted">{{ names.length }} {{ names.length === 1 ? 'name' : 'names' }}</span>
      <button class="button ghost" type="button" :disabled="!changed" @click="text = saved">
        <Undo2 aria-hidden="true" />Discard
      </button>
      <button class="button primary" type="submit" :disabled="!changed || busy || names.length === 0">
        <Save aria-hidden="true" />Save names
      </button>
    </div>
  </form>
</template>

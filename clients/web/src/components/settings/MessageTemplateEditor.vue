<script setup lang="ts">
/**
 * A message the office sends, as Mustache markdown. Your version replaces
 * the shipped one from the next message on; reset goes back to it.
 */
import { computed, ref, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useMessageTemplate } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { humanize } from '@/lib/settings-form';

const props = defineProps<{ id: string }>();
const template = useMessageTemplate(() => props.id);
const text = ref('');
const loaded = ref('');
const showShipped = ref(false);

watch(
  () => template.data.value?.template.source,
  source => {
    if (source !== undefined && (text.value === loaded.value || text.value === '')) {
      text.value = loaded.value = source;
    }
  },
  { immediate: true }
);

const changed = computed(() => text.value !== loaded.value);
const t = computed(() => template.data.value?.template);
const extra = computed(() => t.value?.fields.filter(f => !t.value?.required.includes(f)) ?? []);
const stale = [keys.messageTemplates, keys.messageTemplate(props.id)];

const { busy, error, run } = useAction();

async function save() {
  const ok = await run(
    () =>
      api.putMessageTemplatesById(
        props.id,
        { source: text.value },
        { ifMatch: template.data.value?.etag }
      ),
    stale
  );
  if (ok) loaded.value = text.value;
}

async function reset() {
  const ok = await run(
    () => api.deleteMessageTemplatesById(props.id, { ifMatch: template.data.value?.etag }),
    stale
  );
  if (ok) {
    text.value = loaded.value = '';
  }
}
</script>

<template>
  <section class="panel stack-3">
    <header class="row">
      <h2 class="grow">{{ humanize(id) }}</h2>
      <span v-if="t" class="badge" :class="t.level === 'user' ? 'tone-accent' : 'tone-muted'">
        {{ t.level === 'user' ? 'yours' : 'shipped' }}
      </span>
    </header>
    <p v-if="t" class="muted small"><code>{{ t.file }}</code></p>
    <ErrorNote :error="template.error.value" />
    <div v-if="t" class="fields">
      <span class="label">Must show</span>
      <span v-for="f in t.required" :key="f" class="badge tone-accent mono">{{ `\{\{${f}\}\}` }}</span>
      <span v-if="!t.required.length" class="muted small">nothing</span>
      <template v-if="extra.length">
        <span class="label">Added fields</span>
        <span v-for="f in extra" :key="f" class="badge tone-info mono">{{ f }}</span>
      </template>
      <span class="label">The office fills in</span>
      <span v-for="f in t.context" :key="f" class="badge tone-muted mono">{{ f }}</span>
    </div>
    <textarea v-model="text" class="textarea mono source" spellcheck="false" aria-label="Template" />
    <p class="muted small">
      Markdown with Mustache: <code v-pre>{{field}}</code> shows a value,
      <code v-pre>{{^field}}None{{/field}}</code> stands in when it is empty. Fields of your own
      go in a <code>---</code> front matter as <code>fields: [name]</code>.
    </p>
    <ErrorNote :error="error" />
    <div class="row">
      <button class="button ghost small" type="button" @click="showShipped = !showShipped">
        {{ showShipped ? 'Hide' : 'Show' }} the shipped version
      </button>
      <span class="grow" />
      <button v-if="t?.level === 'user'" class="button danger" type="button" :disabled="busy" @click="reset">
        Go back to the shipped one
      </button>
      <button class="button ghost" type="button" :disabled="!changed" @click="text = loaded">Discard</button>
      <button class="button primary" type="button" :disabled="!changed || busy" @click="save">Save</button>
    </div>
    <pre v-if="showShipped && t" class="shipped">{{ t.builtin }}</pre>
  </section>
</template>

<style scoped>
.source { min-height: 280px; font-size: var(--size-code); line-height: 18px; }
.small { font-size: 12px; }
.fields { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.fields .label { margin-left: 6px; }
.fields .label:first-child { margin-left: 0; }
.shipped { background: var(--sunken); padding: 8px 10px; border-radius: var(--radius); overflow-x: auto; white-space: pre-wrap; margin: 0; }
</style>

<script setup lang="ts">
/** What a worker was given in its turns and what it did, the latest first. */
import { computed, ref } from 'vue';
import { HISTORY_CAP, useHistory } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import RelTime from '@/components/RelTime.vue';

const props = defineProps<{ workerId: string }>();

const STEP = 20;
const last = ref(STEP);
const history = useHistory(() => props.workerId, last);
const entries = computed(() => [...(history.data.value ?? [])].reverse());
const more = computed(() => entries.value.length >= last.value && last.value < HISTORY_CAP);
</script>

<template>
  <div class="history">
    <ErrorNote :error="history.error.value" />
    <p v-if="history.data.value && entries.length === 0" class="empty">It hasn't had a turn yet.</p>
    <article v-for="entry in entries" :key="entry.seq" class="entry" :class="{ did: entry.role === 'assistant' }">
      <template v-if="entry.role === 'assistant'">
        <span class="muted when">Did · <RelTime :at="entry.createdAt" /></span>
        <MarkdownText v-if="entry.content" :source="entry.content" />
        <details v-if="entry.actions?.length">
          <summary>{{ entry.actions.length }} {{ entry.actions.length === 1 ? 'action' : 'actions' }}</summary>
          <ul><li v-for="(action, i) in entry.actions" :key="i" class="mono">{{ action }}</li></ul>
        </details>
      </template>
      <details v-else>
        <summary>Was given · <RelTime :at="entry.createdAt" /></summary>
        <pre>{{ entry.content }}</pre>
      </details>
    </article>
    <button v-if="more" type="button" class="button small" :disabled="history.isFetching.value" @click="last = Math.min(HISTORY_CAP, last * 2)">
      Show earlier
    </button>
  </div>
</template>

<style scoped>
.history { display: grid; gap: 8px; }
.entry { min-width: 0; display: grid; gap: 4px; font-size: 13px; overflow-wrap: anywhere; }
.entry.did { padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius); }
.when, summary { font-size: 12px; }
summary { cursor: pointer; color: var(--text-muted); }
ul { margin: 4px 0 0; padding-left: 18px; font-size: 11px; line-height: 16px; }
pre { margin: 4px 0 0; padding: 8px; max-height: 300px; overflow: auto; white-space: pre-wrap; font: 11px/16px var(--font-mono); background: var(--sunken); border-radius: var(--radius); }
</style>

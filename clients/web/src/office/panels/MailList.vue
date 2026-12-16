<script setup lang="ts">
/** Messages, the latest first; one opens to be read. */
import type { Message } from '@ai-office/contract';
import { computed } from 'vue';
import { useSnapshot } from '@/api/queries';
import MarkdownText from '@/components/MarkdownText.vue';
import RelTime from '@/components/RelTime.vue';

const props = defineProps<{ messages: readonly Message[]; empty: string }>();

const snapshot = useSnapshot();
const names = computed(() => new Map(snapshot.data.value?.workers.map(w => [`worker:${w.id}`, w.name]) ?? []));
const projects = computed(() => new Map(snapshot.data.value?.projects.map(p => [p.id, p.name ?? p.id]) ?? []));
function who(address: string): string {
  if (address === 'user') return 'You';
  if (address === 'ceo') return 'CEO';
  if (address === 'SYSTEM') return 'The office';
  // Someone who left, or a position or project
  return names.value.get(address) ?? address.replace(/^worker:/, '');
}
/** The office's own jobs for the CEO are named in code: `ANALYZE_PROJECT`. */
const isJob = (m: Message) => /^[A-Z]+(_[A-Z]+)+$/.test(m.subject);
const subjectOf = (m: Message) => (isJob(m) ? m.subject[0]! + m.subject.slice(1).toLowerCase().replaceAll('_', ' ') : m.subject);
const latest = computed(() => [...props.messages].sort((a, b) => b.seq - a.seq));
</script>

<template>
  <p v-if="latest.length === 0" class="muted">{{ empty }}</p>
  <details v-for="message in latest" v-else :key="message.id" class="mail">
    <summary>
      <b>{{ subjectOf(message) }}</b>
      <span class="muted">
        {{ who(message.from) }} → {{ who(message.to) }}
        <template v-if="message.projectId"> · {{ projects.get(message.projectId) ?? message.projectId }}</template>
        · <RelTime :at="message.createdAt" />
      </span>
    </summary>
    <p v-if="isJob(message)" class="muted">A job the office gave itself.</p>
    <MarkdownText v-else :source="message.markdown" />
  </details>
</template>

<style scoped>
.mail { border: 1px solid var(--border); border-radius: var(--radius); overflow-wrap: anywhere; }
.mail[open] { border-color: var(--border-strong); }
summary { display: grid; gap: 2px; padding: 7px 10px; cursor: pointer; font-size: 13px; }
summary > span { font-size: 12px; }
.mail > :last-child { margin: 0; padding: 0 10px 8px; font-size: 13px; }
</style>

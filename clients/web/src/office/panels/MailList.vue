<script setup lang="ts">
/** Messages, the latest first; one opens to be read. What still waits for the user can be settled here. */
import type { InboxItem, Message } from '@svanschooten/ai-office-contract';
import { ArrowRight, X } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api, may } from '@/api/client';
import { chatsOf, keys } from '@/api/keys';
import { useInbox } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { isCall } from '@/lib/chat';
import { canAnswer } from '@/lib/inbox';
import { isJob, mailState, titleOf, useNames } from '../mail';

const props = defineProps<{ messages: readonly Message[]; empty: string }>();
const emit = defineEmits<{ open: [id: string] }>();

const { who, projectName } = useNames();
const inbox = useInbox();
const waiting = computed(() => new Map(inbox.data.value?.map(i => [i.id, i]) ?? []));
const latest = computed(() => [...props.messages].sort((a, b) => b.seq - a.seq));

const { busy, error, run } = useAction();
const failed = ref<string>();
function dismiss(item: InboxItem) {
  failed.value = item.id;
  return run(() => api.postInboxByIdDismiss(item.id), [keys.inbox, keys.mail, ...chatsOf({ from: item.senderId }).map(keys.chat)]);
}
</script>

<template>
  <p v-if="latest.length === 0" class="muted">{{ empty }}</p>
  <details v-for="message in latest" v-else :key="message.id" class="mail">
    <summary>
      <b>{{ titleOf(message) }}</b>
      <span class="badge" :class="`tone-${mailState(message).tone}`">{{ mailState(message).label }}</span>
      <span class="muted about">
        {{ who(message.from) }} → {{ who(message.to) }}
        <template v-if="message.projectId"> · {{ projectName(message.projectId) }}</template>
        · <RelTime :at="message.createdAt" />
      </span>
    </summary>
    <div class="stack text">
      <p v-if="isJob(message)" class="muted">A job the office gave itself.</p>
      <template v-else-if="isCall(message)">
        <p>{{ waiting.has(message.id) ? 'A call of a tool waits for you. Open it to see all of it, and to answer.' : 'A call of a tool. Open it to see what was sent and how it went.' }}</p>
        <div v-if="!waiting.has(message.id)" class="row">
          <button type="button" class="button small" @click="emit('open', message.id)">Open<ArrowRight aria-hidden="true" /></button>
        </div>
      </template>
      <MarkdownText v-else :source="message.markdown" />
      <template v-if="waiting.has(message.id)">
        <ErrorNote v-if="failed === message.id" :error="error" />
        <div class="row">
          <button type="button" class="button small" @click="emit('open', message.id)">
            {{ canAnswer(waiting.get(message.id)!) && !isCall(message) ? 'Answer' : 'Open' }}<ArrowRight aria-hidden="true" />
          </button>
          <button v-if="may('interact') && !isCall(message)" type="button" class="button small ghost" :disabled="busy" @click="dismiss(waiting.get(message.id)!)">
            <X aria-hidden="true" />Dismiss
          </button>
        </div>
      </template>
    </div>
  </details>
</template>

<style scoped>
.mail { border: 1px solid var(--border); border-radius: var(--radius); overflow-wrap: anywhere; }
.mail[open] { border-color: var(--border-strong); }
summary { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 8px; align-items: center; padding: 7px 10px; cursor: pointer; font-size: 13px; }
.about { grid-column: 1 / -1; font-size: 12px; }
.text { padding: 0 10px 8px; font-size: 13px; }
.text > p { margin: 0; }
</style>

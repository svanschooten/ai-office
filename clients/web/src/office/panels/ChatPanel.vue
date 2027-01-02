<script setup lang="ts">
/** Writing with a worker or the CEO: what was said, how far each message has come, and the next one. */
import { MessageCircleQuestionMark, Send } from '@lucide/vue';
import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { useQueryClient } from '@tanstack/vue-query';
import { computed, nextTick, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { addressOf, CHAT_CAP, useChat } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import AttachFiles from '@/components/files/AttachFiles.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { filesOf, holding, sentAway, trayOf, type SentWith } from '@/lib/attachments';
import ConnectionCallCard from '@/components/connections/ConnectionCallCard.vue';
import { chatOf, isCall, openQuestion, progressOf, subjectOf, unread } from '@/lib/chat';
import { letterTo, typedSince, type Letter } from '@/lib/drafts';

/** A worker, or the CEO as `ceo`. */
const props = defineProps<{ who: { id: string; name: string; status?: string | undefined; projectId?: string | undefined } }>();

const chat = useChat(() => props.who.id);
const lines = computed(() => (chat.data.value === undefined ? [] : chatOf(chat.data.value)));
const capped = computed(() => {
  const data = chat.data.value;
  return data !== undefined && (data.sent.length === CHAT_CAP || data.received.length === CHAT_CAP);
});
/** Answered here, while the chat doesn't say so yet. */
const answered = ref<string | undefined>();
const question = computed(() => {
  const open = openQuestion(lines.value);
  return open?.id === answered.value ? undefined : open;
});
const waiting = computed(() => unread(lines.value));

const letter = computed(() => letterTo(props.who.id));
const written = computed(() => letter.value.markdown.trim() !== '');
/** Whether a question is open is known, or won't be. */
const known = computed(() => chat.data.value !== undefined || chat.error.value !== null);
/** An open question is answered first, unless the user wants something else. None: the user has to say. */
const kind = computed(() => {
  const { kind: chosen, question: asked } = letter.value;
  if (chosen === 'answer') {
    if (question.value !== undefined && question.value.id === asked) return chosen;
    if (written.value) return undefined;
  } else if (chosen !== undefined) return chosen;
  if (!known.value) return undefined;
  return question.value === undefined ? 'ask' : 'answer';
});
function choose(chosen: Letter['kind']) {
  letter.value.kind = chosen;
  letter.value.question = chosen === 'answer' ? question.value?.id : undefined;
}
// What is being written stays what it was begun as, whatever arrives or goes meanwhile
watch([written, known, letter], () => {
  if (written.value && letter.value.kind === undefined) choose(kind.value);
}, { immediate: true, flush: 'sync' });
const KINDS = {
  answer: { label: 'Answer', hint: 'Goes to the question it waits with.' },
  ask: { label: 'Ask', hint: 'It answers in a turn of its own, which costs tokens.' },
  note: { label: 'Note', hint: 'It reads this, and may not answer.' },
} as const;
const kinds = computed(() =>
  // The CEO takes no notes: it only acts on what is asked
  props.who.id === 'ceo' ? (['ask'] as const) : question.value === undefined ? (['ask', 'note'] as const) : (['answer', 'ask', 'note'] as const)
);

const tray = computed(() => trayOf(`chat ${props.who.id}`));
/** Files go with what is about a project only. */
const sentWith = computed<SentWith | undefined>(() => {
  const answering = kind.value === 'answer';
  const project = answering ? question.value?.projectId : props.who.projectId;
  if (project === undefined) return undefined;
  if (answering) return { for: 'answer', project };
  return { for: 'message', project, to: addressOf(props.who.id), intent: kind.value === 'note' ? 'inform' : 'request' };
});

/** Files that don't go with this don't hold it up either. */
const waits = computed(() => sentWith.value !== undefined && holding(tray.value));

const client = useQueryClient();
const { busy, error, run } = useAction();
const stale = computed(() => [
  keys.chat(props.who.id),
  keys.inbox,
  ...(sentWith.value?.project ? [keys.attachments(sentWith.value.project)] : []),
]);

/** Refreshes what is shown also when it failed: it may be about something that is gone. */
async function act(action: () => Promise<unknown>) {
  if (await run(action, stale.value)) return;
  await Promise.all(stale.value.map(queryKey => client.invalidateQueries({ queryKey: [...queryKey] })));
}

async function send() {
  const sent = letter.value;
  const text = sent.markdown;
  const markdown = text.trim();
  const as = kind.value;
  const files = tray.value;
  if (markdown === '' || as === undefined || busy.value || waits.value) return;
  const attached = sentWith.value === undefined ? {} : filesOf(files);
  const { id, projectId } = props.who;
  const asked = as === 'answer' ? question.value : undefined;
  await act(async () => {
    if (asked === undefined) {
      await api.postMessages({
        to: addressOf(id),
        subject: subjectOf(markdown),
        markdown,
        intent: as === 'note' ? 'inform' : 'request',
        // Its conversation about the project, not one beside it
        ...(projectId === undefined ? {} : { projectId }),
        ...attached,
      });
    } else {
      await api.postInboxByIdRespond(asked.id, { response: markdown, ...attached });
      answered.value = asked.id;
    }
    sentAway(files, attached);
    const next = typedSince(text, sent.markdown);
    // Emptied first, so that the next one begins anew
    Object.assign(sent, { markdown: '', kind: undefined, question: undefined });
    sent.markdown = next;
  });
}

/** One that is gone from the inbox already, dismissed elsewhere, is as good as cleared. */
const dismiss = (id: string) =>
  api.postInboxByIdDismiss(id).catch((e: unknown) => {
    if (!(e instanceof ApiRequestError) || e.status !== 404) throw e;
  });
const clear = () => {
  const ids = waiting.value.map(m => m.id);
  return act(async () => {
    const failed = (await Promise.allSettled(ids.map(dismiss))).find(r => r.status === 'rejected');
    if (failed !== undefined) throw failed.reason;
  });
};

function onKey(event: KeyboardEvent) {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  void send();
}

// At the latest message to begin with, and after that unless the user looks back
const end = ref<HTMLElement | null>(null);
const near = () => {
  const box = end.value?.closest('.content');
  return !box || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
};
watch(
  () => lines.value.at(-1)?.message.id,
  async (_, before) => {
    if (before !== undefined && !near()) return;
    await nextTick();
    end.value?.scrollIntoView({ block: 'end' });
  },
  { immediate: true }
);
</script>

<template>
  <div class="chat">
    <ErrorNote :error="chat.error.value" />
    <p v-if="capped" class="muted">Only the latest messages are shown.</p>
    <p v-if="chat.data.value && lines.length === 0" class="empty">You haven't written to each other yet.</p>
    <template v-for="{ message, mine } in lines" :key="message.id">
      <ConnectionCallCard v-if="!mine && isCall(message)" :id="message.id" />
      <article v-else class="bubble" :class="{ mine, asks: message === question }">
        <div class="from">{{ mine ? 'You' : who.name }} · <RelTime :at="message.createdAt" /></div>
        <b v-if="message.intent === 'notification'">{{ message.subject }}</b>
        <MarkdownText :source="message.markdown" />
        <span v-if="message === question" class="state tone-warn">
          <MessageCircleQuestionMark aria-hidden="true" />Waits for your answer
        </span>
        <span v-else-if="mine" class="state" :class="`tone-${progressOf(message, lines, who.status === 'paused').tone}`">
          {{ progressOf(message, lines, who.status === 'paused').label }}
        </span>
      </article>
    </template>
    <div v-if="waiting.length && may('interact')" class="row muted inbox">
      <span class="grow">{{ waiting.length }} of these {{ waiting.length === 1 ? 'is' : 'are' }} still in your inbox</span>
      <button type="button" class="button small" :disabled="busy" @click="clear">Clear</button>
    </div>
    <form v-if="may('interact')" class="write" @submit.prevent="send">
      <div v-if="kinds.length > 1" class="segmented" role="group" aria-label="Kind of message">
        <button v-for="k in kinds" :key="k" type="button" :aria-pressed="kind === k" @click="choose(k)">
          {{ KINDS[k].label }}
        </button>
      </div>
      <textarea
        v-model="letter.markdown"
        class="textarea"
        rows="2"
        :placeholder="`To ${who.name} (markdown)`"
        :aria-label="`Message to ${who.name}`"
        @keydown="onKey"
      />
      <AttachFiles v-if="sentWith" :tray="tray" :sent="sentWith" :disabled="busy" />
      <p v-else-if="tray.items.length" class="muted hint">The files you chose stay here: they go with a message about a project only.</p>
      <ErrorNote :error="error" />
      <div class="row">
        <span class="muted grow hint">{{ kind ? KINDS[kind].hint : known ? 'That question no longer waits for an answer. Choose what this is.' : '' }}</span>
        <button class="button primary small" type="submit" title="Ctrl + Enter" :disabled="busy || waits || !kind || !written">
          <Send aria-hidden="true" />Send
        </button>
      </div>
    </form>
    <span ref="end" />
  </div>
</template>

<style scoped>
.chat { display: grid; gap: 8px; }
.bubble {
  max-width: 90%; justify-self: start; display: grid; gap: 4px; padding: 8px 10px; overflow-wrap: anywhere;
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
}
.bubble.mine {
  justify-self: end; background: color-mix(in srgb, var(--accent-fill) 14%, var(--surface));
  border-color: color-mix(in srgb, var(--accent-fill) 40%, var(--border));
}
.bubble.asks { border-color: var(--warn-fg); }
.from { font-size: 11px; color: var(--text-muted); }
.state { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600; color: var(--c-fg); }
.mine .state { justify-self: end; }
.state svg { width: 12px; height: 12px; }
.inbox { font-size: 12px; }
/* In sight however long the conversation is; over the padding of what scrolls */
.write {
  position: sticky; bottom: calc(-1 * var(--space-3)); display: grid; gap: 6px; margin: 0 calc(-1 * var(--space-3)) calc(-1 * var(--space-3));
  padding: 10px var(--space-3) var(--space-3); background: var(--surface); border-top: 1px solid var(--border);
  max-height: 70vh; overflow-y: auto;
}
.write .textarea { min-height: 56px; }
.segmented { justify-self: start; }
.hint { font-size: 12px; }
</style>

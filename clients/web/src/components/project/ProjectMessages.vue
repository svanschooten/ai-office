<script setup lang="ts">
import type { Project } from '@svanschooten/ai-office-contract';
import { Send } from '@lucide/vue';
import { computed, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { THREAD_CAP, useTeam, useThread, useThreads } from '@/api/queries';
import { useAction } from '@/lib/action';
import { filesOf, holding, sentAway, trayOf, type SentWith } from '@/lib/attachments';
import { replySubject } from '@/lib/chat';
import { draftOf, isEmpty, typedSince } from '@/lib/drafts';
import { clock } from '@/lib/format';
import { nameIn } from '@/lib/team';
import ErrorNote from '../ErrorNote.vue';
import AttachFiles from '../files/AttachFiles.vue';
import MarkdownText from '../MarkdownText.vue';
import RelTime from '../RelTime.vue';
import JobHelp from './JobHelp.vue';

const props = defineProps<{ projectId: string; /** The project, if it is a small job: it has no manager to write to. */ job?: Project | undefined }>();

const threads = useThreads(() => props.projectId);
const draft = computed(() => draftOf(props.projectId));
// What is being written stays with its conversation
watch(draft, d => {
  if (isEmpty(d)) d.thread = undefined;
}, { immediate: true });
const selected = computed({
  get: () => draft.value.thread,
  set: thread => (draft.value.thread = thread),
});
const messages = useThread(() => props.projectId, selected);
const team = useTeam(() => props.projectId);

const sorted = computed(() =>
  [...(threads.data.value ?? [])].sort((a, b) => b.lastAt.localeCompare(a.lastAt))
);
watch(sorted, list => {
  // Not known yet
  if (threads.data.value === undefined) return;
  if (selected.value === undefined || !list.some(t => t.threadId === selected.value)) {
    selected.value = list[0]?.threadId;
  }
}, { immediate: true });

/** `worker:abc` as its name; `user` as you. */
function who(address: string): string {
  if (address === 'user') return 'You';
  if (address === 'ceo') return 'CEO';
  const [kind, id] = address.split(':');
  if (kind === 'worker' && id !== undefined) return nameIn(team.value, id) ?? id;
  return address;
}
const shown = computed(() =>
  [...(messages.data.value ?? [])].sort((a, b) => a.seq - b.seq)
);

const { busy, error, run } = useAction();

const tray = computed(() => trayOf(`message ${props.projectId}`));
const recipient = computed(() => (draft.value.to === 'pm' ? `pm:${props.projectId}` : 'ceo'));
// The CEO answers what it is asked, and does nothing with a note
const intent = computed(() => (draft.value.to === 'ceo' ? 'request' : 'inform'));
const sentWith = computed<SentWith>(() => ({ for: 'message', project: props.projectId, to: recipient.value, intent: intent.value }));

async function send() {
  const { projectId } = props;
  const written = draft.value;
  const { subject, markdown, thread } = written;
  const reply = shown.value.at(-1);
  const replying = selected.value !== undefined && subject.trim() === '' && reply;
  const files = tray.value;
  if (holding(files)) return;
  const attached = filesOf(files);
  await run(async () => {
    const sent = await api.postMessages({
      to: recipient.value,
      projectId,
      subject:
        subject.trim() ||
        (replying ? replySubject(reply.subject) : markdown.trim().slice(0, 60)),
      markdown: markdown.trim(),
      intent: intent.value,
      ...(replying ? { replyTo: reply.id } : {}),
      ...attached,
    });
    sentAway(files, attached);
    // Unless the user went to another conversation since
    if (written.thread === thread) written.thread = sent.threadId;
    written.subject = typedSince(subject, written.subject);
    written.markdown = typedSince(markdown, written.markdown);
  }, [keys.threads(projectId), keys.attachments(projectId)]);
}
</script>

<template>
  <div class="messages">
    <nav class="threads stack" aria-label="Threads">
      <ErrorNote :error="threads.error.value" />
      <p v-if="threads.data.value?.length === 0" class="muted">No messages yet.</p>
      <button
        v-for="thread in sorted"
        :key="thread.threadId"
        type="button"
        class="thread"
        :aria-current="thread.threadId === selected"
        @click="selected = thread.threadId"
      >
        <b>{{ thread.subject }}</b>
        <span class="muted row">
          {{ thread.messages }} messages
          <span v-if="thread.open" class="badge tone-warn">{{ thread.open }} open</span>
          <span class="grow" />
          <RelTime :at="thread.lastAt" />
        </span>
      </button>
    </nav>
    <section class="stack-3 conversation">
      <ErrorNote :error="messages.error.value" />
      <p v-if="messages.data.value?.length === THREAD_CAP" class="muted">
        Showing the latest {{ THREAD_CAP }} messages of this conversation.
      </p>
      <div class="chat">
        <article
          v-for="message in shown"
          :key="message.id"
          class="bubble"
          :class="{ mine: message.from === 'user' }"
        >
          <div class="from">
            {{ who(message.from) }} → {{ who(message.to) }} · {{ message.intent }} ·
            <time :datetime="message.createdAt">{{ clock(message.createdAt) }}</time>
          </div>
          <b v-if="message === shown[0]" class="subject">{{ message.subject }}</b>
          <MarkdownText :source="message.markdown" />
        </article>
      </div>
      <JobHelp v-if="job" class="panel" :project="job" />
      <form v-else-if="may('interact')" class="panel stack" @submit.prevent="send">
        <div class="row">
          <span class="label">To</span>
          <div class="segmented" role="group" aria-label="Recipient">
            <button type="button" :aria-pressed="draft.to === 'pm'" @click="draft.to = 'pm'">
              Project manager
            </button>
            <button type="button" :aria-pressed="draft.to === 'ceo'" @click="draft.to = 'ceo'">
              CEO
            </button>
          </div>
        </div>
        <input
          v-model="draft.subject"
          class="input"
          :placeholder="selected ? 'Subject (empty: reply in this thread)' : 'Subject'"
          aria-label="Subject"
        />
        <textarea v-model="draft.markdown" class="textarea" rows="3" placeholder="Message (markdown)" aria-label="Message" />
        <AttachFiles :tray="tray" :sent="sentWith" :disabled="busy" />
        <ErrorNote :error="error" />
        <div class="row">
          <span class="muted grow hint">{{ draft.to === 'ceo' ? 'It answers each message on its own, without what was said before. That costs tokens.' : '' }}</span>
          <button class="button primary" type="submit" :disabled="busy || holding(tray) || !draft.markdown.trim()">
            <Send aria-hidden="true" />Send
          </button>
        </div>
      </form>
    </section>
  </div>
</template>

<style scoped>
.messages { display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: var(--space-3); align-items: start; }
.thread {
  text-align: left; display: grid; gap: 2px; padding: 8px 10px; border-radius: var(--radius);
  border: 1px solid var(--border); background: var(--surface); color: var(--text); cursor: pointer;
  font: inherit;
}
.thread[aria-current='true'] { border-color: var(--accent-fg); box-shadow: inset 3px 0 0 var(--accent-fg); }
.thread b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.thread .row { font-size: 11px; gap: 6px; flex-wrap: nowrap; }
.chat { display: grid; gap: 8px; }
.bubble { max-width: 85%; padding: 8px 10px; border-radius: var(--radius); border: 1px solid var(--border); background: var(--surface); display: grid; gap: 4px; }
.bubble.mine { justify-self: end; background: color-mix(in srgb, var(--accent-fill) 14%, var(--surface)); border-color: color-mix(in srgb, var(--accent-fill) 40%, var(--border)); }
.from { font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-muted); }
[data-style='retro'] .bubble.mine { background: var(--highlight-fill); color: var(--highlight-on); border-color: var(--border-strong); }
[data-style='retro'] .bubble.mine .from { color: var(--highlight-on); opacity: 0.75; }
@media (max-width: 900px) { .messages { grid-template-columns: minmax(0, 1fr); } }
.hint { font-size: 12px; }
</style>

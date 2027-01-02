<script setup lang="ts">
/** A message in the inbox: what it says, what helps with it, and answering or dismissing it. */
import type { InboxItem, Project } from '@svanschooten/ai-office-contract';
import { FolderOpen, Paperclip, PlugZap, RotateCw, Search, Send, X, type LucideIcon } from '@lucide/vue';
import { computed } from 'vue';
import { api, may } from '@/api/client';
import { chatsOf, keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import AttachFiles from '@/components/files/AttachFiles.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import JobHelp from '@/components/project/JobHelp.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { filesOf, holding, sentAway, trayOf } from '@/lib/attachments';
import { answers } from '@/lib/drafts';
import { canAnswer, isMessage, senderOf } from '@/lib/inbox';
import { pausedBecause, PAUSE_HELPS } from '@/lib/states';

const props = defineProps<{
  item: InboxItem;
  /** The name of its project. */
  project: string | undefined;
  /** The small job it is about, if it is about one. */
  job?: Project | undefined;
  /** Its project, if that is paused. */
  stopped?: Project | undefined;
}>();

/** In place of the office's words, which name commands: why it is paused, and where to go on. */
const paused = computed(() => {
  const project = props.item.action === 'go_on_project' ? props.stopped : undefined;
  if (project === undefined) return undefined;
  const why = pausedBecause(project) ?? 'you paused it';
  return {
    text: `${props.project} is paused, because ${why}.`,
    ...(PAUSE_HELPS[project.pauseReason ?? 'user'] ?? PAUSE_HELPS['user']!),
  };
});

/** Where what it asks for is done. */
const HELPS: Partial<Record<NonNullable<InboxItem['action']>, { to: string; label: string; icon: LucideIcon }>> = {
  connect_provider: { to: '/settings/backends?connect=1', label: 'Connect a provider', icon: PlugZap },
  connect_search: { to: '/settings/tools', label: 'Set up web search', icon: Search },
  restart: { to: '/settings/office', label: 'Restart from Settings', icon: RotateCw },
};
/** None for one that this page doesn't know, of a newer daemon. */
const help = computed(() => (props.item.action && may('admin') ? HELPS[props.item.action] : undefined));

const { busy, error, run } = useAction();
/** The inbox, and the chat with the worker who wrote it. */
const stale = computed(() => [
  keys.inbox,
  keys.mail,
  ...(props.item.projectId ? [keys.attachments(props.item.projectId)] : []),
  ...chatsOf({ from: props.item.senderId }).map(keys.chat),
]);
const answer = computed(() => (answers[props.item.id] ?? '').trim());

const tray = computed(() => trayOf(`answer ${props.item.id}`));

async function reply() {
  const { id } = props.item;
  const response = answer.value;
  const files = tray.value;
  if (response === '' || holding(files)) return;
  const attached = filesOf(files);
  if (!(await run(() => api.postInboxByIdRespond(id, { response, ...attached }), stale.value))) return;
  sentAway(files, attached);
  delete answers[id];
}

async function dismiss() {
  const { id } = props.item;
  if (await run(() => api.postInboxByIdDismiss(id), stale.value)) delete answers[id];
}
</script>

<template>
  <article class="panel stack item">
    <span class="clip" aria-hidden="true"><Paperclip /></span>
    <header class="muted">
      <b class="sender display">{{ senderOf(item) }}</b>
      <RouterLink v-if="item.projectId" :to="`/projects/${item.projectId}`">{{ project }}</RouterLink>
      <span class="grow" />
      <RelTime :at="item.createdAt" />
    </header>
    <template v-if="paused">
      <p>{{ paused.text }} {{ paused.hint }}</p>
      <div class="row">
        <RouterLink class="button primary" :to="`/projects/${item.projectId}`"><FolderOpen aria-hidden="true" />{{ paused.label }}</RouterLink>
      </div>
    </template>
    <MarkdownText v-else :source="item.text" />
    <div v-if="help" class="row">
      <RouterLink class="button primary" :to="help.to"><component :is="help.icon" aria-hidden="true" />{{ help.label }}</RouterLink>
    </div>
    <JobHelp v-if="job && item.action === 'continue_job'" :project="job" told />
    <component
      :is="canAnswer(item) ? 'form' : 'div'"
      v-if="may('interact') && isMessage(item)"
      class="stack"
      @submit.prevent="reply"
    >
      <template v-if="canAnswer(item)">
        <label class="sr-only" :for="`answer-${item.id}`">Your answer</label>
        <textarea :id="`answer-${item.id}`" v-model="answers[item.id]" class="textarea" placeholder="Your answer" rows="2" />
        <AttachFiles v-if="item.projectId" :tray="tray" :sent="{ for: 'answer', project: item.projectId }" :disabled="busy" />
      </template>
      <ErrorNote :error="error" />
      <div class="row">
        <button v-if="canAnswer(item)" class="button primary" type="submit" :disabled="busy || holding(tray) || !answer">
          <Send aria-hidden="true" />Answer
        </button>
        <button class="button ghost" type="button" :disabled="busy" @click="dismiss"><X aria-hidden="true" />Dismiss</button>
      </div>
    </component>
  </article>
</template>

<style scoped>
.sender { color: var(--text); font-size: 14px; }
/* A long line of code scrolls in its own box, and doesn't make the page wider. */
.item { grid-template-columns: minmax(0, 1fr); }
.item header { flex-wrap: wrap; }
.clip { display: none; }
[data-style='retro'] .clip { display: block; position: absolute; top: -12px; right: 24px; color: var(--text-muted); transform: rotate(8deg); }
[data-style='retro'] .clip svg { width: 28px; height: 28px; }
</style>

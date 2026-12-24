<script setup lang="ts">
/** What waits for the user: decisions, then messages to answer. The inbox page, and the tray in the building. */
import type { InboxItem } from '@ai-office/contract';
import { ArrowRight, Paperclip, PlugZap, RotateCw, Search, Send, X } from '@lucide/vue';
import { computed, reactive } from 'vue';
import { RouterLink } from 'vue-router';
import { api, may } from '@/api/client';
import { chatsOf, keys } from '@/api/keys';
import { LIST_CAP, useInbox, usePendingStaff, useProjects } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import RelTime from '@/components/RelTime.vue';
import StaffRequestCard from '@/components/StaffRequestCard.vue';
import StateBadge from '@/components/StateBadge.vue';
import { useAction } from '@/lib/action';
import { answers } from '@/lib/drafts';
import { canAnswer, isMessage, reEvaluates, senderOf, withoutDecisions } from '@/lib/inbox';
import { AWAITS_USER, projectLook } from '@/lib/states';

/** `inside` the building: a decision is made on its project's floor, so it emits that instead of leaving for the page. */
const props = defineProps<{ inside?: boolean; /** Just this item, by its id. */ only?: string }>();
const emit = defineEmits<{ decide: [projectId: string] }>();

const inbox = useInbox();
const projects = useProjects();
const staff = usePendingStaff();

const decisions = computed(
  () => projects.data.value?.filter(p => AWAITS_USER.includes(p.status)) ?? []
);
const projectName = (id: string | undefined) =>
  projects.data.value?.find(p => p.id === id)?.name ?? id;

/** Less what is among the decisions already. */
const messages = computed(() =>
  withoutDecisions(inbox.data.value ?? [], decisions.value, staff.data.value ?? []).filter(i => props.only === undefined || i.id === props.only)
);

const { busy, error, run } = useAction();
const failed = reactive<{ id?: string }>({});
/** The inbox, and the chat with the worker who wrote it. */
const staleBy = (item: InboxItem) => [keys.inbox, keys.mail, ...chatsOf({ from: item.senderId }).map(keys.chat)];

async function reply(item: InboxItem) {
  failed.id = item.id;
  const text = (answers[item.id] ?? '').trim();
  if (text === '') return;
  if (await run(() => api.postInboxByIdRespond(item.id, { response: text }), staleBy(item))) {
    delete answers[item.id];
  }
}

async function dismiss(item: InboxItem) {
  failed.id = item.id;
  if (await run(() => api.postInboxByIdDismiss(item.id), staleBy(item))) delete answers[item.id];
}

const empty = computed(
  () =>
    props.only === undefined &&
    inbox.data.value !== undefined &&
    messages.value.length === 0 &&
    decisions.value.length === 0 &&
    (staff.data.value?.length ?? 0) === 0
);
</script>

<template>
  <ErrorNote :error="inbox.error.value" />

  <p v-if="empty" class="empty">Nothing waits for you. The office is on it.</p>

  <section v-if="only === undefined && (decisions.length || staff.data.value?.length)" class="stack-3">
    <h2>Decisions</h2>
    <component
      :is="inside ? 'button' : RouterLink"
      v-for="project in decisions"
      :key="project.id"
      v-bind="inside ? { type: 'button' } : { to: `/projects/${project.id}` }"
      class="panel decision"
      @click="inside && emit('decide', project.id)"
    >
      <StateBadge :look="projectLook(project.status)" solid />
      <div class="grow">
        <h3>{{ project.name ?? project.id }}</h3>
        <p class="muted">
          {{
            project.status === 'proposed'
              ? 'The CEO proposes a team. Review it before work starts.'
              : 'The team has a plan. Approve it to start the work.'
          }}
        </p>
      </div>
      <ArrowRight aria-hidden="true" class="go" />
    </component>
    <StaffRequestCard
      v-for="request in staff.data.value ?? []"
      :key="request.id"
      :request="request"
      show-project
    />
  </section>

  <section v-if="messages.length" class="stack-3">
    <h2 v-if="only === undefined">Messages</h2>
    <p v-if="only === undefined && inbox.data.value?.length === LIST_CAP" class="muted">
      Showing the oldest {{ LIST_CAP }}: answer or dismiss some to see the rest.
    </p>
    <article v-for="item in messages" :key="item.id" class="panel stack item">
      <span class="clip" aria-hidden="true"><Paperclip /></span>
      <header class="muted">
        <b class="sender display">{{ senderOf(item) }}</b>
        <RouterLink v-if="item.projectId" :to="`/projects/${item.projectId}`">
          {{ projectName(item.projectId) }}
        </RouterLink>
        <span class="grow" />
        <RelTime :at="item.createdAt" />
      </header>
      <MarkdownText :source="item.text" />
      <p v-if="reEvaluates(item)" class="muted hint">
        To have the project analyzed again, run <code>ai-office project re-evaluate {{ reEvaluates(item) }}</code>.
      </p>
      <div v-if="item.action && may('admin')" class="row">
        <RouterLink
          v-if="item.action === 'connect_provider'"
          class="button primary"
          to="/settings/backends?connect=1"
        >
          <PlugZap aria-hidden="true" />Connect a provider
        </RouterLink>
        <RouterLink v-else-if="item.action === 'connect_search'" class="button primary" to="/settings/tools">
          <Search aria-hidden="true" />Set up web search
        </RouterLink>
        <RouterLink v-else-if="item.action === 'restart'" class="button primary" to="/settings/office">
          <RotateCw aria-hidden="true" />Restart from Settings
        </RouterLink>
      </div>
      <form v-if="may('interact') && canAnswer(item)" class="stack" @submit.prevent="reply(item)">
        <label class="sr-only" :for="`answer-${item.id}`">Your answer</label>
        <textarea
          :id="`answer-${item.id}`"
          v-model="answers[item.id]"
          class="textarea"
          placeholder="Your answer"
          rows="2"
        />
        <ErrorNote v-if="failed.id === item.id" :error="error" />
        <div class="row">
          <button
            class="button primary"
            type="submit"
            :disabled="busy || !(answers[item.id] ?? '').trim()"
          >
            <Send aria-hidden="true" />Answer
          </button>
          <button class="button ghost" type="button" :disabled="busy" @click="dismiss(item)">
            <X aria-hidden="true" />Dismiss
          </button>
        </div>
      </form>
      <div v-else-if="may('interact') && isMessage(item)" class="stack">
        <ErrorNote v-if="failed.id === item.id" :error="error" />
        <div class="row">
          <button class="button ghost" type="button" :disabled="busy" @click="dismiss(item)"><X aria-hidden="true" />Dismiss</button>
        </div>
      </div>
    </article>
  </section>
</template>

<style scoped>
.decision { display: flex; text-align: left; color: inherit; font: inherit; cursor: pointer; gap: var(--space-3); align-items: center; }
.decision .go { width: 18px; height: 18px; color: var(--text-muted); }
.sender { color: var(--text); font-size: 14px; }
.item header { flex-wrap: wrap; }
.hint { margin: 0; overflow-wrap: anywhere; }
.clip { display: none; }
[data-style='retro'] .clip { display: block; position: absolute; top: -12px; right: 24px; color: var(--text-muted); transform: rotate(8deg); }
[data-style='retro'] .clip svg { width: 28px; height: 28px; }
</style>

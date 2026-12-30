<script setup lang="ts">
/**
 * A call of a tool that asks: all that will be sent, and the user's answer.
 * During the call the service can ask the user something too.
 * What is sent was written by a model: it is only ever shown as plain text,
 * hidden characters and all.
 */
import { ApiRequestError, type ConnectionCall, type PostConnectionCallsByIdAnswerBody } from '@svanschooten/ai-office-contract';
import { Check, Send, X } from '@lucide/vue';
import { useQueryClient } from '@tanstack/vue-query';
import { computed, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useConnectionCall } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { serviceOf, visibleJson, visibleLine } from '@/lib/connections';
import { answers } from '@/lib/drafts';
import ServiceQuestion from './ServiceQuestion.vue';

const props = defineProps<{ id: string; /** Offer to put it away once it is settled. */ hideable?: boolean }>();
const emit = defineEmits<{ hide: [] }>();

const query = useConnectionCall(() => props.id);
const call = computed(() => query.data.value);

const service = computed(() => serviceOf(call.value?.url));
const from = computed(() => service.value ?? visibleLine(call.value?.connection ?? ''));
const sent = computed(() => (call.value === undefined ? '' : visibleJson(call.value.arguments)));
const lines = computed(() => sent.value.split('\n').length);
const long = computed(() => lines.value > 10 || sent.value.length > 400);

const client = useQueryClient();
const { busy, error, run } = useAction();
const remember = ref(false);
const refusing = ref(false);
/** Kept with the answers being written, until it is sent. */
const draft = computed(() => `call-${props.id}`);

/** What the user can answer now: the call itself, or a question of the service. */
const open = computed(() => {
  const { state, question } = call.value ?? {};
  return state === 'waiting' ? 'call' : state === 'asks' ? `question ${question?.id}` : undefined;
});
/** The last that was open while this card showed it. */
const shown = ref<string>();
watch(open, now => (shown.value = now ?? shown.value), { immediate: true });
/** The last this card sent an answer to, and the last whose answer was taken. */
const tried = ref<string>();
const mine = ref<string>();
const elsewhere = computed(
  () =>
    shown.value !== undefined &&
    open.value === undefined &&
    !busy.value &&
    mine.value !== shown.value &&
    (tried.value !== shown.value || (error.value instanceof ApiRequestError && error.value.status === 409))
);
/** The user said no to the service, here. */
const saidNo = ref(false);

/** Send an answer to what is open, and show what became of the call. */
async function send(post: () => Promise<ConnectionCall>, taken: () => void = () => {}) {
  const { id } = props;
  const to = open.value;
  tried.value = to;
  const ok = await run(async () => {
    const now = await post();
    mine.value = to;
    client.setQueryData(keys.connectionCall(id), now);
    taken();
  }, [keys.inbox, keys.mail, keys.connections]);
  // Someone else may have answered, or the office closed it
  if (!ok) await client.invalidateQueries({ queryKey: [...keys.inbox] });
}

const reply = (question: string, body: Omit<PostConnectionCallsByIdAnswerBody, 'question'>) =>
  send(() => api.postConnectionCallsByIdAnswer(props.id, { question, ...body }), () => (saidNo.value = !body.yes));

async function answer(allow: boolean) {
  const { id } = props;
  const key = draft.value;
  const why = (answers[key] ?? '').trim();
  const kept = remember.value && may('admin') ? { remember: true } : {};
  await send(
    () =>
      allow
        ? api.postConnectionCallsByIdAllow(id, kept)
        : api.postConnectionCallsByIdRefuse(id, { ...(why === '' ? {} : { why }), ...kept }),
    () => delete answers[key]
  );
}

const outcome = computed(() => {
  const { state, note } = call.value ?? {};
  const why = note === undefined ? '' : visibleLine(note);
  if (saidNo.value && (state === 'sent' || state === 'failed')) {
    return { tone: 'tone-info', text: `You said no to ${from.value}. The worker has its answer.` };
  }
  switch (state) {
    case 'sending':
      return { tone: 'tone-info', text: 'Allowed, and on its way.' };
    case 'sent':
      return { tone: 'tone-ok', text: 'Sent. The worker has the answer.' };
    case 'failed':
      return { tone: 'tone-warn', text: 'Sent, and the service says that it failed. The worker has its answer.' };
    case 'refused':
      return {
        tone: 'tone-info',
        text: `Refused: nothing was sent.${why ? ` Reason given: ${why}` : ''}${mine.value !== undefined && remember.value ? ' The tool is off from now on.' : ''}`,
      };
    case 'closed':
      return { tone: 'tone-warn', text: `Closed: nothing was sent${why ? `, because ${why}` : ''}.` };
    case 'unknown':
      return { tone: 'tone-danger', text: 'No answer came. It may have been done; look at the service. It is not tried again.' };
    default:
      return undefined;
  }
});
</script>

<template>
  <article class="panel stack-3 call" :data-call="id">
    <ErrorNote :error="query.error.value" />
    <template v-if="call">
      <header>
        <Send aria-hidden="true" class="icon" />
        <h3 v-if="call.state === 'asks'" class="grow">
          {{ from }} asks you something before it goes on with <span class="mono">{{ visibleLine(call.tool) }}</span>
        </h3>
        <h3 v-else class="grow">
          {{ visibleLine(call.workerName) }} wants to use <span class="mono">{{ visibleLine(call.tool) }}</span>
        </h3>
      </header>
      <p v-if="call.state === 'waiting'">This tool asks you first. Nothing has been sent.</p>
      <p v-else-if="call.state === 'asks'">{{ visibleLine(call.workerName) }} used this tool, and {{ from }} wants an answer from you first.</p>
      <dl class="fact-list">
        <dt>Service</dt>
        <dd>
          <template v-if="service">{{ service }}, </template>connection {{ visibleLine(call.connection) }}
          <span v-if="call.url" class="mono address">{{ visibleLine(call.url) }}</span>
        </dd>
        <dt>Tool</dt><dd class="mono">{{ visibleLine(call.tool) }}</dd>
        <dt>Worker</dt><dd>{{ visibleLine(call.workerName) }}</dd>
        <dt>Project</dt>
        <dd><RouterLink :to="`/projects/${call.projectId}`">{{ visibleLine(call.projectName ?? call.projectId) }}</RouterLink></dd>
        <dt>Since</dt><dd><RelTime :at="call.createdAt" /></dd>
      </dl>
      <div class="stack">
        <span class="label">{{ call.state === 'waiting' ? 'All that will be sent' : call.state === 'asks' ? 'What the worker sent' : 'Its arguments' }}</span>
        <span v-if="long" class="size">
          This is long: {{ lines }} lines, {{ sent.length.toLocaleString('en') }} characters. Scroll in the box to read all of it.
        </span>
        <pre class="sent" dir="ltr" tabindex="0" aria-label="All that is sent">{{ sent }}</pre>
      </div>

      <template v-if="call.state === 'waiting'">
        <template v-if="may('approve')">
          <div v-if="may('admin')" class="stack">
            <label class="row pick">
              <input v-model="remember" type="checkbox" name="remember" :disabled="busy" />
              <span>Remember for this tool</span>
            </label>
            <span class="muted small">
              If you allow: later calls go out without asking, unseen, in every project with this connection.
              If you refuse: the tool is turned off.
            </span>
          </div>
          <form v-if="refusing" class="stack-3" @submit.prevent="answer(false)">
            <label class="field">
              <span class="label">Why not? (optional, the worker reads it)</span>
              <textarea v-model="answers[draft]" class="textarea" name="why" rows="2" maxlength="2000" />
            </label>
            <div class="row">
              <button type="submit" class="button danger" :disabled="busy"><X aria-hidden="true" />{{ busy ? 'Sending…' : 'Refuse this call' }}</button>
              <button type="button" class="button ghost" :disabled="busy" @click="refusing = false">Back</button>
            </div>
          </form>
          <div v-else class="row">
            <button type="button" class="button ok" :disabled="busy" @click="answer(true)"><Check aria-hidden="true" />{{ busy ? 'Sending…' : 'Allow this call' }}</button>
            <button type="button" class="button danger" :disabled="busy" @click="refusing = true"><X aria-hidden="true" />Refuse</button>
          </div>
        </template>
        <p v-else class="muted">Allowing or refusing it takes a token with the <code>approve</code> scope.</p>
      </template>
      <ServiceQuestion v-else-if="call.state === 'asks' && call.question" :key="open ?? ''" :question="call.question" :from="from" :busy="busy" @answer="body => reply(call!.question!.id, body)" />
      <template v-else>
        <p v-if="elsewhere" class="muted">This was answered elsewhere, or closed by the office, while you were looking.</p>
        <p v-if="outcome" class="note" :class="outcome.tone" role="status"><span>{{ outcome.text }}</span></p>
      </template>
      <ErrorNote :error="error" />
      <div v-if="hideable && open === undefined && call.state !== 'sending'" class="row">
        <button type="button" class="button small ghost" @click="emit('hide')">Put away</button>
      </div>
    </template>
  </article>
</template>

<style scoped>
.call { border-color: var(--highlight-fg); grid-template-columns: minmax(0, 1fr); }
header { display: flex; gap: var(--space-2); align-items: flex-start; }
.icon { width: 18px; height: 18px; flex: none; color: var(--highlight-fg); }
h3 { min-width: 0; overflow-wrap: anywhere; }
p { margin: 0; overflow-wrap: anywhere; }
dd { unicode-bidi: isolate; }
.address { display: block; color: var(--text-muted); }
.size { font-size: 12px; font-weight: 600; }
.sent {
  margin: 0; padding: 8px 10px; background: var(--sunken); border: 1px solid var(--border-strong); border-radius: var(--radius);
  white-space: pre-wrap; overflow-wrap: anywhere; max-height: 260px; overflow: auto;
}
.pick { flex-wrap: nowrap; cursor: pointer; }
.small { font-size: 12px; }
</style>

<script setup lang="ts">
/** What the CEO's analysis asks the user or finds unclear, to answer or dismiss here, and what was written down elsewhere. */
import { MessageCircleQuestion, Pencil, RefreshCw, Send, X } from '@lucide/vue';
import type { Project, ProjectAnswers } from '@svanschooten/ai-office-contract';
import { computed, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useAnswers } from '@/api/queries';
import { useAction } from '@/lib/action';
import { filesOf, holding, sentAway, trayOf } from '@/lib/attachments';
import { answers as drafts } from '@/lib/drafts';
import ErrorNote from '../ErrorNote.vue';
import AttachFiles from '../files/AttachFiles.vue';
import MarkdownText from '../MarkdownText.vue';

const props = defineProps<{ project: Pick<Project, 'id' | 'status'> }>();

const query = useAnswers(() => props.project.id);
const questions = computed(() => query.data.value?.questions ?? []);
const notes = computed(() => query.data.value?.notes ?? '');
const { busy, error, run } = useAction();

type Asked = ProjectAnswers['questions'][number];

/** Questions that are answered or dismissed already, whose answer is being changed. */
const changing = ref<string[]>([]);
/** The question whose answer could not be kept. */
const failed = ref<string>();
watch(
  () => props.project.id,
  () => {
    changing.value = [];
    failed.value = undefined;
  }
);

const ended = computed(() => ['completed', 'cancelled', 'archived'].includes(props.project.status));
const mayAnswer = computed(() => may('interact') && !ended.value);
/** A new analysis takes the answers in: until the team is approved. */
const mayAnalyze = computed(
  () => may('approve') && props.project.status === 'proposed' && questions.value.some(q => q.answer !== undefined || q.dismissed)
);

const draftOf = (question: string) => `${props.project.id} ${question}`;
const trayFor = (question: string) => trayOf(`question ${draftOf(question)}`);
const settled = (q: Asked) => q.answer !== undefined || q.dismissed === true;
const writes = (q: Asked) => mayAnswer.value && (!settled(q) || changing.value.includes(q.question));
const stop = (question: string) => {
  changing.value = changing.value.filter(q => q !== question);
};
function change(question: string, answer = '') {
  drafts[draftOf(question)] ??= answer;
  changing.value = [...changing.value, question];
}

async function answer(question: string) {
  const { id } = props.project;
  const draft = draftOf(question);
  const tray = trayFor(question);
  if (holding(tray)) return;
  const attached = filesOf(tray);
  failed.value = question;
  const kept = await run(
    () => api.postProjectsByIdAnswers(id, { question, answer: (drafts[draft] ?? '').trim(), ...attached }),
    [keys.project(id)]
  );
  if (!kept) return;
  sentAway(tray, attached);
  delete drafts[draft];
  stop(question);
}

async function dismiss(ambiguity: string) {
  const { id } = props.project;
  failed.value = ambiguity;
  const gone = await run(() => api.postProjectsByIdDismissAmbiguity(id, { ambiguity }), [keys.project(id)]);
  if (gone) delete drafts[draftOf(ambiguity)];
}

function analyze() {
  failed.value = undefined;
  return run(() => api.postProjectsByIdReEvaluate(props.project.id), [keys.project(props.project.id), keys.projects, keys.inbox]);
}
</script>

<template>
  <section v-if="questions.length || notes || query.error.value" class="panel stack-3">
    <header>
      <MessageCircleQuestion aria-hidden="true" class="icon" />
      <h2 class="grow">Questions</h2>
    </header>
    <ErrorNote :error="query.error.value" />
    <div v-for="(q, i) in questions" :key="q.question" class="stack">
      <p :id="`question-${i}`">
        <span v-if="q.kind === 'ambiguity'" class="label">Unclear</span> <b>{{ q.question }}</b>
      </p>
      <form v-if="writes(q)" class="stack" @submit.prevent="answer(q.question)">
        <textarea v-model="drafts[draftOf(q.question)]" class="textarea" rows="2" placeholder="Your answer" :aria-labelledby="`question-${i}`" />
        <AttachFiles :tray="trayFor(q.question)" :sent="{ for: 'answer', project: project.id }" :disabled="busy" />
        <ErrorNote v-if="failed === q.question" :error="error" />
        <div class="row">
          <button class="button primary small" type="submit" :disabled="busy || holding(trayFor(q.question)) || !(drafts[draftOf(q.question)] ?? '').trim()">
            <Send aria-hidden="true" />Answer
          </button>
          <button v-if="settled(q)" class="button ghost small" type="button" :disabled="busy" @click="stop(q.question)">
            {{ q.dismissed ? 'Leave it dismissed' : 'Keep the old one' }}
          </button>
          <button v-else-if="q.kind === 'ambiguity'" class="button ghost small" type="button" :disabled="busy" @click="dismiss(q.question)">
            <X aria-hidden="true" />Dismiss
          </button>
        </div>
      </form>
      <div v-else-if="q.answer !== undefined" class="answer">
        <p>{{ q.answer }}</p>
        <button v-if="mayAnswer" class="button ghost small" type="button" @click="change(q.question, q.answer)">
          <Pencil aria-hidden="true" />Change
        </button>
      </div>
      <div v-else-if="q.dismissed" class="answer">
        <p class="muted">Dismissed: the team decides</p>
        <button v-if="mayAnswer" class="button ghost small" type="button" @click="change(q.question)">
          <Pencil aria-hidden="true" />Answer it
        </button>
      </div>
      <p v-else class="muted">{{ ended ? 'Not answered' : 'Not answered yet' }}</p>
    </div>
    <div v-if="notes" class="stack">
      <h3 class="label">Also written down in project.md</h3>
      <MarkdownText :source="notes" />
    </div>
    <p v-if="mayAnswer && project.status === 'awaiting_plan_approval'" class="muted">
      The project manager is told of your answers, but leaves the plan you are asked to approve as it is. If they change it, reject the plan and say so.
    </p>
    <div v-if="mayAnalyze" class="stack">
      <p class="muted">Your answers go to the project manager once you approve the team. If they change who is needed, have the project analyzed again first.</p>
      <ErrorNote v-if="failed === undefined" :error="error" />
      <div class="row">
        <button class="button small" type="button" :disabled="busy" @click="analyze"><RefreshCw aria-hidden="true" />Analyze again</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.icon { width: 18px; height: 18px; color: var(--accent-fg); }
p { margin: 0; }
.answer { display: flex; align-items: flex-start; gap: var(--space-2); }
.answer p { flex: 1; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>

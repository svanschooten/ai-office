<script setup lang="ts">
/**
 * A lesson the office drafted from a review: what was sent back, the text,
 * which the user may change, and where it goes.
 */
import type { Lesson, LessonProposal } from '@svanschooten/ai-office-contract';
import { Check, Lightbulb, X } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useLessons } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { changes, inSameList, LESSON_LENGTH, oneLine } from '@/lib/lessons';

const props = defineProps<{ proposal: LessonProposal; projectName: string }>();
const { busy, error, run } = useAction();

// The office's, and those of the project it comes from
const lessons = useLessons(() => props.proposal.projectId);
const there = computed(() => lessons.data.value?.lessons ?? []);

const text = ref(props.proposal.text);
// A draft may be right for its own project only
const level = ref<Lesson['level']>('project');
/** The lesson it takes the place of; empty for none. */
const instead = ref('');
const old = computed(() => (lessons.data.value === undefined ? undefined : changes(props.proposal, there.value)));
const options = computed(() => inSameList(there.value, props.proposal.position, level.value));

// A change goes where the old one is, unless the user chose already
const chosen = ref(false);
watch(
  old,
  now => {
    if (chosen.value || now === undefined || now === 'gone') return;
    level.value = now.level;
    instead.value = now.id;
  },
  { immediate: true }
);
// Never one that isn't in the list shown
watch(options, now => {
  if (instead.value !== '' && !now.some(l => l.id === instead.value)) instead.value = '';
});

const stale = [keys.lessons, keys.inbox];
const approve = () =>
  run(() => {
    const written = oneLine(text.value);
    return api.postLessonsProposalsByIdApprove(props.proposal.id, {
      ...(written === props.proposal.text ? {} : { text: written }),
      replaces: instead.value === '' ? [] : [instead.value],
      level: level.value,
    });
  }, stale);
const reject = () => run(() => api.postLessonsProposalsByIdReject(props.proposal.id), stale);
</script>

<template>
  <article class="panel stack-3 proposal">
    <header>
      <Lightbulb aria-hidden="true" class="icon" />
      <h3 class="grow">For a {{ proposal.position }}</h3>
      <RelTime class="muted" :at="proposal.createdAt" />
    </header>
    <div class="stack">
      <span class="muted">
        Sent back in {{ proposal.taskId }} of
        <RouterLink :to="`/projects/${proposal.projectId}`">{{ projectName }}</RouterLink>
      </span>
      <p class="quote review">{{ proposal.review }}</p>
    </div>
    <form v-if="may('approve')" class="stack-3" @submit.prevent="approve">
      <label class="field">
        <span class="label">Lesson</span>
        <textarea v-model="text" class="textarea" :maxlength="LESSON_LENGTH" required />
        <span class="hint">Check that it is right: a model wrote it. Workers get exactly this text.</span>
      </label>
      <p v-if="proposal.replaces" class="about">
        <span class="label">Changes</span> {{ proposal.replaces.text }}
        <span v-if="old === 'gone'" class="hint warn">That lesson was edited or removed since.</span>
      </p>
      <p v-if="proposal.similar" class="about">
        <span class="label">Much like</span> {{ proposal.similar.text }}
      </p>
      <div class="where">
        <label class="field">
          <span class="label">For</span>
          <select v-model="level" class="select" @change="chosen = true">
            <option value="project">Only {{ projectName }}</option>
            <option value="user">Every project</option>
          </select>
        </label>
        <label class="field grow">
          <span class="label">In the place of</span>
          <select v-model="instead" class="select" @change="chosen = true">
            <option value="">None: add it to the list</option>
            <option v-for="l in options" :key="l.id" :value="l.id">{{ l.text }}</option>
          </select>
        </label>
      </div>
      <ErrorNote :error="lessons.error.value" />
      <ErrorNote :error="error" />
      <div class="row">
        <button class="button ok" type="submit" :disabled="busy || !lessons.data.value || text.trim() === ''">
          <Check aria-hidden="true" />Approve
        </button>
        <button class="button danger" type="button" :disabled="busy" @click="reject">
          <X aria-hidden="true" />Reject
        </button>
      </div>
    </form>
    <template v-else>
      <p>{{ proposal.text }}</p>
      <p v-if="proposal.replaces" class="about"><span class="label">Changes</span> {{ proposal.replaces.text }}</p>
      <p v-if="proposal.similar" class="about"><span class="label">Much like</span> {{ proposal.similar.text }}</p>
    </template>
  </article>
</template>

<style scoped>
.icon { width: 18px; height: 18px; color: var(--highlight-fg); }
.review { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 180px; overflow-y: auto; }
.textarea { min-height: 60px; }
.about { overflow-wrap: anywhere; }
.hint { font-size: 11px; }
.warn { color: var(--warn-fg); }
.where { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.where .field { min-width: 0; }
.where .grow { flex: 1 1 220px; }
</style>

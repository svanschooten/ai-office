<script setup lang="ts">
/**
 * What earlier reviews taught (ADR-025): the drafts that wait for the user,
 * and the lessons workers get, of the office and of one project.
 */
import type { Lesson } from '@ai-office/contract';
import { Combine, Plus } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { LIST_CAP, useLessonProposals, useLessons, usePositions, useProjects } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import LessonDialog from '@/components/lessons/LessonDialog.vue';
import LessonRow from '@/components/lessons/LessonRow.vue';
import ProposalCard from '@/components/lessons/ProposalCard.vue';
import { useAction } from '@/lib/action';
import { byPosition, canMerge } from '@/lib/lessons';

const route = useRoute();
const router = useRouter();

/** The project whose own lessons are shown too: in the address, so it can be linked to. */
const project = computed({
  get: () => (typeof route.query['project'] === 'string' ? route.query['project'] : ''),
  set: id => void router.replace({ query: id === '' ? {} : { project: id } }),
});
const shownProject = computed(() => project.value || undefined);

const projects = useProjects();
const proposals = useLessonProposals();
const lessons = useLessons(shownProject);
const positions = usePositions();

const nameOf = (id: string) => projects.data.value?.find(p => p.id === id)?.name ?? id;
const groups = computed(() => byPosition(lessons.data.value?.lessons ?? []));

const picked = ref<ReadonlySet<string>>(new Set());
watch(project, () => (picked.value = new Set()));
function pick(id: string) {
  const now = new Set(picked.value);
  if (!now.delete(id)) now.add(id);
  picked.value = now;
}
/** Those picked that are still there. */
const chosen = computed(() => (lessons.data.value?.lessons ?? []).filter(l => picked.value.has(l.id)));

const editing = ref<readonly Lesson[]>([]);
const open = ref(false);
function write(what: readonly Lesson[]) {
  editing.value = what;
  open.value = true;
}

const { run } = useAction();
async function remove(id: string) {
  await api.deleteLessonsById(id, { project: shownProject.value });
  await run(async () => {}, [keys.lessons]);
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Lessons</h1>
        <p class="sub">What earlier reviews taught. Workers get the lessons for their position with each task.</p>
      </div>
      <label class="row">
        <span class="label">Show</span>
        <select v-model="project" class="select pick">
          <option value="">The office's lessons</option>
          <option v-for="p in projects.data.value ?? []" :key="p.id" :value="p.id">
            Those of {{ p.name ?? p.id }} too
          </option>
        </select>
      </label>
      <button v-if="may('approve')" class="button primary" type="button" @click="write([])">
        <Plus aria-hidden="true" />Add a lesson
      </button>
    </div>

    <section v-if="proposals.data.value?.length || proposals.error.value" class="stack-3" aria-label="Proposals">
      <div>
        <h2>Waiting for you</h2>
        <p class="muted">Drafted from what was sent back in completed projects. No worker gets one before you approve it.</p>
      </div>
      <ErrorNote :error="proposals.error.value" />
      <p v-if="proposals.data.value?.length === LIST_CAP" class="muted">
        Showing the oldest {{ LIST_CAP }}: decide on some to see the rest.
      </p>
      <div class="proposals">
        <ProposalCard
          v-for="p in proposals.data.value ?? []"
          :key="p.id"
          :proposal="p"
          :project-name="nameOf(p.projectId)"
        />
      </div>
    </section>

    <ErrorNote :error="lessons.error.value" />
    <p v-if="lessons.data.value && groups.length === 0" class="empty">
      No lessons yet. Write one yourself, or let the office draft them from reviews: set
      <code>lessons.enabled</code> in the settings, or run <code>ai-office project lessons on</code> for one project.
    </p>
    <div v-if="chosen.length" class="note tone-info picked" role="status">
      <span class="grow">
        {{ chosen.length }} picked{{
          chosen.length > 1 && !canMerge(chosen) ? '. Only lessons for one position, in one list, can be made one' : ''
        }}
      </span>
      <button class="button small" type="button" :disabled="!canMerge(chosen)" @click="write(chosen)">
        <Combine aria-hidden="true" />Make one of them
      </button>
      <button class="button ghost small" type="button" @click="picked = new Set()">Clear</button>
    </div>
    <section v-for="group in groups" :key="group.position" class="panel">
      <header>
        <h2 class="grow">{{ group.position }}</h2>
        <span class="muted">{{ group.used }} of at most {{ lessons.data.value?.maxPerPosition }}</span>
      </header>
      <ul class="ledger">
        <LessonRow
          v-for="lesson in group.lessons"
          :key="lesson.id"
          :lesson="lesson"
          :picked="picked.has(lesson.id)"
          :remove="() => remove(lesson.id)"
          @pick="pick(lesson.id)"
          @edit="write([lesson])"
        />
      </ul>
    </section>
    <LessonDialog
      v-model:open="open"
      :lessons="editing"
      :project="shownProject"
      :project-name="shownProject && nameOf(shownProject)"
      :positions="[...(positions.data.value?.keys() ?? [])]"
      @saved="picked = new Set()"
    />
  </div>
</template>

<style scoped>
.pick { width: auto; max-width: 260px; }
.proposals { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(420px, 100%), 1fr)); gap: var(--space-3); align-items: start; }
ul { list-style: none; margin: 0; padding: 0; }
.picked { align-items: center; }
</style>

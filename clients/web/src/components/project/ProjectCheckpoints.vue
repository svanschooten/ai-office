<script setup lang="ts">
/** A project's checkpoints: those that wait for the user, the others, and adding, changing or dropping one. */
import type { Checkpoint, Project } from '@svanschooten/ai-office-contract';
import { Flag, Plus } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useCheckpoints } from '@/api/queries';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import SettingsDialog from '@/components/settings/SettingsDialog.vue';
import { useAction } from '@/lib/action';
import { checkpointLook, nothingTyped, readCheckpoint, tasksIn, type TypedCheckpoint } from '@/lib/checkpoints';
import { ENDED } from '@/lib/states';
import CheckpointCard from './CheckpointCard.vue';
import CheckpointFields from './CheckpointFields.vue';

const props = defineProps<{
  project: Pick<Project, 'id' | 'status' | 'maxCheckpoints'>;
  /** Shown with a plan, in its panel. */
  inside?: boolean;
}>();

const query = useCheckpoints(() => props.project.id);
const all = computed(() => query.data.value ?? []);
const waiting = computed(() => all.value.filter(c => c.status === 'waiting'));
const proposed = computed(() => all.value.some(c => c.status === 'proposed'));
/** Nothing more comes of one that ended. */
const open = computed(() => props.project.status !== 'completed' && !ENDED.includes(props.project.status));
const mayChange = computed(() => open.value && may('approve'));
/** Its plan is still to be made. */
const planning = computed(() => ['analyzing', 'proposed', 'staffing', 'planning', 'awaiting_plan_approval'].includes(props.project.status));

const { busy, error, run } = useAction();
const refresh = () => [keys.project(props.project.id), keys.inbox];

/** Being added (without an id) or changed. */
const form = ref<{ id?: string; was?: Checkpoint; typed: TypedCheckpoint; after: string; meanwhile: string }>();
watch(() => props.project.id, () => (form.value = undefined));
const read = computed(() => (form.value === undefined ? {} : readCheckpoint(form.value.typed)));
const add = () => {
  error.value = null;
  form.value = { typed: nothingTyped(), after: '', meanwhile: '' };
};
const edit = (was: Checkpoint) => {
  error.value = null;
  form.value = {
    id: was.id,
    was,
    typed: { kind: was.kind, text: was.text, amount: String(was.amount ?? ''), approval: was.approval },
    after: was.after.join(', '),
    meanwhile: was.meanwhile.join(', '),
  };
};
/** The office itself sees when the others are reached. */
const placed = computed(() => ['own', 'design', 'milestones'].includes(form.value?.was?.kind ?? '') && !planning.value);

async function save() {
  const { value } = read.value;
  const now = form.value;
  if (value === undefined || now === undefined || busy.value) return;
  const { id } = props.project;
  const { was } = now;
  const tasks = (which: 'after' | 'meanwhile') => {
    const typed = tasksIn(now[which]);
    return placed.value && typed.join() !== was?.[which].join() ? { [which]: typed } : {};
  };
  const done = await run(
    () =>
      was === undefined
        ? api.postProjectsByIdCheckpoints(id, value)
        : api.patchProjectsByIdCheckpointsByCheckpoint(id, was.id, {
            approval: value.approval,
            ...(value.text === undefined || value.text === was.text ? {} : { text: value.text }),
            ...(value.amount === undefined || value.amount === was.amount ? {} : { amount: value.amount }),
            ...tasks('after'),
            ...tasks('meanwhile'),
          }),
    refresh()
  );
  if (done) form.value = undefined;
}
const drop = async (id: string) => {
  await api.deleteProjectsByIdCheckpointsByCheckpoint(props.project.id, id);
  await run(async () => undefined, refresh());
};

/** What was chosen for how many its plan may propose, until it is saved. */
const limitError = useAction();
const limit = (event: Event) => {
  const field = event.target as HTMLInputElement;
  const text = field.value.trim();
  if (!field.checkValidity()) return void field.reportValidity();
  void limitError.run(
    () => api.patchProjectsById(props.project.id, { maxCheckpoints: text === '' ? null : Number(text) }),
    [keys.project(props.project.id)]
  );
};
</script>

<template>
  <section v-if="open || all.length" class="stack-3 checkpoints" :class="{ panel: !inside }">
    <header>
      <Flag aria-hidden="true" class="icon" />
      <component :is="inside ? 'h3' : 'h2'" class="grow">Checkpoints</component>
      <button v-if="mayChange" type="button" class="button small" @click="add"><Plus aria-hidden="true" />Add</button>
    </header>
    <ErrorNote :error="query.error.value" />
    <CheckpointCard v-for="c in waiting" :id="c.id" :key="`card-${c.id}`" :project-id="project.id" :paused="project.status === 'paused'" />
    <p v-if="query.data.value && all.length === 0" class="muted">None: the team works on until the project is completed. Add one where you want to look first.</p>
    <p v-else-if="proposed" class="muted">Those proposed count once you approve the plan. Drop what you don’t want.</p>
    <ul v-if="all.length">
      <li v-for="c in all" :key="c.id">
        <span class="mono muted">{{ c.id }}</span>
        <div class="grow">
          <span>{{ c.text }}</span>
          <span class="badge" :class="`tone-${checkpointLook(c).tone}`">{{ checkpointLook(c).label }}</span>
          <span v-if="!c.approval" class="muted"> only tells you</span>
          <p v-if="c.reason && c.status !== 'waiting'" class="muted">{{ c.reason }}</p>
          <p v-if="c.needs.length && c.status !== 'waiting'" class="muted">Comes with {{ c.needs.join(', ') }}, which that builds on</p>
          <p v-if="c.comesAfter && c.status !== 'waiting'" class="muted">Comes after {{ c.comesAfter }}, says the project manager. Is it earlier? Change it, and name its tasks.</p>
          <p v-if="c.holds.length && c.status !== 'waiting'" class="muted">Holds {{ c.holds.join(', ') }}</p>
        </div>
        <div v-if="mayChange && !['waiting', 'passed'].includes(c.status)" class="row">
          <button type="button" class="button small ghost" :aria-label="`Change ${c.id}`" @click="edit(c)">Change</button>
          <ActionDialog
            label="Drop"
            :title="`Drop checkpoint ${c.id}?`"
            :description="`${c.text}. Nothing waits for it any more.`"
            variant="danger"
            small
            :action="() => drop(c.id)"
          />
        </div>
      </li>
    </ul>
    <label v-if="mayChange && planning" class="field limit">
      <span class="label">The most its plan may propose</span>
      <input class="input mono" type="number" min="0" max="20" step="1" placeholder="By the office’s setting" :value="project.maxCheckpoints ?? ''" @change="limit" />
    </label>
    <ErrorNote :error="limitError.error.value" />

    <SettingsDialog
      :open="form !== undefined"
      :title="form?.id ? `Change checkpoint ${form.id}` : 'Add a checkpoint'"
      description="You see what changed there, and approve it or ask for a change."
      @update:open="form = $event ? form : undefined"
    >
      <form v-if="form" class="stack-3" novalidate @submit.prevent="save">
        <CheckpointFields v-model="form.typed" :fixed="form.id !== undefined" />
        <template v-if="placed">
          <label class="field">
            <span class="label">Reached once these tasks are done</span>
            <input v-model="form.after" class="input mono" placeholder="T1, T2" />
          </label>
          <label class="field">
            <span class="label">Tasks that may go on without your answer</span>
            <input v-model="form.meanwhile" class="input mono" />
          </label>
        </template>
        <ErrorNote :error="error" />
        <div class="actions">
          <span v-if="read.problem" class="muted grow">{{ read.problem }}</span>
          <button type="button" class="button ghost" @click="form = undefined">Cancel</button>
          <button type="submit" class="button primary" :disabled="busy || read.value === undefined">{{ form.id ? 'Save' : 'Add' }}</button>
        </div>
      </form>
    </SettingsDialog>
  </section>
</template>

<style scoped>
.checkpoints { grid-template-columns: minmax(0, 1fr); }
.icon { width: 18px; height: 18px; color: var(--accent-fg); }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
li { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: flex-start; }
li .grow { flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
li .badge { margin-left: 6px; }
li p, .checkpoints > p { margin: 0; font-size: 13px; }
.limit { max-width: 260px; }
</style>

<script setup lang="ts">
/**
 * Helps a small job on: an answer when its worker is stuck, more budget, or a
 * word while it is at work. Or makes it a project, when it is too large.
 * Shows only until the job has ended.
 */
import type { Project } from '@svanschooten/ai-office-contract';
import { useQueryClient } from '@tanstack/vue-query';
import { Hand, Send, Users } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useTasks } from '@/api/queries';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import AttachFiles from '@/components/files/AttachFiles.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import { useAction } from '@/lib/action';
import { filesOf, holding, sentAway, trayOf } from '@/lib/attachments';
import { answers } from '@/lib/drafts';
import { limitsOf } from '@/lib/result';
import LimitFields from './LimitFields.vue';

const props = defineProps<{
  project: Project;
  /** Only while it stands still. */
  stopped?: boolean;
  /** Why it stopped is said already, where this is shown. */
  told?: boolean;
}>();

const tasks = useTasks(() => props.project.id, () => props.project.kind === 'job');
const blocked = computed(() => tasks.data.value?.find(t => t.status === 'blocked'));
const paused = computed(() => props.project.status === 'paused');
const shown = computed(
  () =>
    props.project.kind === 'job' &&
    (paused.value || (props.project.status === 'executing' && (blocked.value !== undefined || props.stopped !== true)))
);
const broke = computed(() => paused.value && props.project.pauseReason === 'budget');
const title = computed(() =>
  blocked.value ? 'Its worker needs your help' : broke.value ? 'Its budget ran out' : paused.value ? 'It is paused' : 'Tell its worker something'
);

/** The same text wherever this is open for the job. */
const draft = computed(() => `job ${props.project.id}`);
const note = computed(() => (answers[draft.value] ?? '').trim());
const tray = computed(() => trayOf(draft.value));
const typed = ref({ cost: '', tokens: '' });
const limits = computed(() => limitsOf(typed.value));
/** At work, there is nothing to set going: it takes something to say. */
const ready = computed(
  () => limits.value.problem === undefined && !holding(tray.value) && (paused.value || blocked.value !== undefined || note.value !== '' || limits.value.limits !== undefined)
);

const stale = computed(() => [keys.project(props.project.id), keys.projects, keys.snapshot, keys.usage, keys.inbox]);
const { busy, error, run } = useAction();
async function goOn() {
  if (busy.value || !ready.value) return;
  const { id } = props.project;
  const key = draft.value;
  const more = limits.value.limits;
  const files = tray.value;
  const attached = filesOf(files);
  const body = { ...attached, ...(note.value === '' ? {} : { note: note.value }), ...(more === undefined ? {} : { more }) };
  if (!(await run(() => api.postJobsByIdContinue(id, body), stale.value))) return;
  sentAway(files, attached);
  delete answers[key];
  typed.value = { cost: '', tokens: '' };
}

const client = useQueryClient();
async function toProject() {
  await api.postJobsByIdToProject(props.project.id);
  for (const queryKey of stale.value) void client.invalidateQueries({ queryKey: [...queryKey] });
}
</script>

<template>
  <section v-if="shown && may('approve')" class="stack-3 help">
    <header v-if="!told">
      <Hand aria-hidden="true" class="icon" />
      <h2 class="grow">{{ title }}</h2>
    </header>
    <MarkdownText v-if="blocked?.note && !told" :source="blocked.note" />
    <form class="stack-3" novalidate @submit.prevent="goOn">
      <label class="field">
        <span class="label">{{ blocked ? 'Your answer, or a hint' : paused ? 'Something to tell it (optional)' : 'Your message' }}</span>
        <textarea v-model="answers[draft]" class="textarea" rows="3" maxlength="20000" />
      </label>
      <AttachFiles :tray="tray" :sent="{ for: 'job', project: project.id }" :disabled="busy" />
      <details :open="broke">
        <summary>Let it use more</summary>
        <LimitFields v-model="typed" class="more" label="On top of what was spent" :problem="limits.problem" />
      </details>
      <ErrorNote :error="error ?? tasks.error.value" />
      <div class="row">
        <button type="submit" class="button primary" :disabled="busy || !ready">
          <Send aria-hidden="true" />{{ blocked || paused ? 'Have it go on' : 'Send' }}
        </button>
        <ActionDialog
          label="Make it a project"
          :title="`Make ${project.name ?? project.id} a project?`"
          description="For work that is too large for one worker. The worker leaves and its files stay. The CEO then proposes a team, which you approve before anyone starts."
          :action="toProject"
        >
          <template #icon><Users aria-hidden="true" /></template>
        </ActionDialog>
      </div>
    </form>
  </section>
</template>

<style scoped>
header { display: flex; align-items: center; gap: var(--space-2); }
.icon { width: 18px; height: 18px; color: var(--accent-fg); }
summary { cursor: pointer; font-size: 13px; }
.more { margin-top: var(--space-2); }
</style>

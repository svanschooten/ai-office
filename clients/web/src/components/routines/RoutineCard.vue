<script setup lang="ts">
/** A routine: when it runs, how the last run went, and what the user can do with it. */
import type { Routine } from '@svanschooten/ai-office-contract';
import { FolderOpen, History, Pause, Pencil, Play, Repeat, Trash2, Users } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useAction } from '@/lib/action';
import { now } from '@/lib/format';
import { useOfficeFiles } from '@/lib/office-files';
import { describeGrants } from '@/lib/outside';
import { dayAndTime, isHeldUp, mayUse, remarkOf, routineLook, runLook, whenOf } from '@/lib/routines';
import ActionDialog from '../ActionDialog.vue';
import ErrorNote from '../ErrorNote.vue';
import JobBadge from '../JobBadge.vue';
import OfficeFilesNote from '../OfficeFilesNote.vue';
import SettingsDialog from '../settings/SettingsDialog.vue';
import StateBadge from '../StateBadge.vue';
import RoutineForm from './RoutineForm.vue';
import RoutineRuns from './RoutineRuns.vue';

const props = defineProps<{ routine: Routine }>();
const { busy, error, run } = useAction();
const { held, accept } = useOfficeFiles(error, () => props.routine.rootDirectory);

const editing = ref(false);
const history = ref(false);
const last = computed(() => props.routine.lastRun);
const running = computed(() => last.value?.outcome === 'running');
const stale = [keys.routines, keys.projects, keys.snapshot];

const start = (what: 'run' | 'resume') => {
  const accepted = accept();
  return run(() => (what === 'run' ? api.postRoutinesByIdRun(props.routine.id, accepted) : api.postRoutinesByIdResume(props.routine.id, accepted)), stale);
};
const pause = () => run(() => api.postRoutinesByIdPause(props.routine.id), [keys.routines]);
const removed = useAction();
const remove = async () => {
  if (!(await removed.run(() => api.deleteRoutinesById(props.routine.id), [keys.routines]))) throw removed.error.value;
};
</script>

<template>
  <article class="panel stack routine">
    <header>
      <h2 class="grow name">{{ routine.name }}</h2>
      <JobBadge v-if="routine.kind === 'job'" />
      <span v-else class="badge tone-info"><Users aria-hidden="true" />Project</span>
      <StateBadge :look="routineLook(routine.status)" />
    </header>
    <p v-if="routine.description !== routine.name" class="description">{{ routine.description }}</p>
    <p v-if="routine.status === 'stopped'" class="note tone-danger">
      It stopped, as {{ routine.failures }} runs in a row went wrong. Look at the last ones, and have it go on when that is solved.
    </p>
    <dl class="fact-list">
      <dt>When</dt><dd>{{ whenOf(routine.schedule) }}</dd>
      <template v-if="routine.nextAt">
        <dt>Next run</dt><dd>{{ dayAndTime(routine.nextAt) }}<template v-if="isHeldUp(routine, now)">, waits until its folder is free</template></dd>
      </template>
      <dt>Last run</dt>
      <dd v-if="last" class="row">
        <StateBadge :look="runLook(last.outcome)" />{{ dayAndTime(last.startedAt) }}
        <RouterLink v-if="last.projectId" :to="`/projects/${last.projectId}`">{{ running ? 'Follow it' : 'What it made' }}</RouterLink>
        <span v-if="last.outcome !== 'completed' && last.note" class="muted">{{ remarkOf(last) }}</span>
      </dd>
      <dd v-else>Not yet</dd>
      <dt>Each run may use</dt><dd>{{ mayUse(routine) }}</dd>
      <template v-if="routine.connections?.length">
        <dt>Connections</dt><dd>{{ describeGrants(routine.connections) }}</dd>
      </template>
      <template v-if="routine.web === false">
        <dt>Web</dt><dd>No web</dd>
      </template>
    </dl>
    <div class="row muted folder"><FolderOpen aria-hidden="true" /><span class="mono">{{ routine.rootDirectory }}</span></div>

    <OfficeFilesNote v-if="held.length > 0" :files="held" />
    <ErrorNote v-else :error="error" />
    <div class="row">
      <template v-if="may('approve')">
        <button type="button" class="button small" :disabled="busy || running" @click="start('run')">
          <Play aria-hidden="true" />{{ held.length > 0 ? 'Use these files and run' : 'Run now' }}
        </button>
        <button v-if="routine.status === 'on'" type="button" class="button small" :disabled="busy" @click="pause"><Pause aria-hidden="true" />Pause</button>
        <button v-else type="button" class="button small" :disabled="busy" @click="start('resume')">
          <Repeat aria-hidden="true" />{{ held.length > 0 ? 'Use these files and resume' : 'Resume' }}
        </button>
        <button type="button" class="button small" @click="editing = true"><Pencil aria-hidden="true" />Change</button>
      </template>
      <button type="button" class="button small" :aria-expanded="history" @click="history = !history"><History aria-hidden="true" />History</button>
      <span class="grow" />
      <ActionDialog
        v-if="may('approve')"
        label="Remove"
        :title="`Remove ${routine.name}?`"
        description="It doesn't run any more, and its history goes. What its runs made stays."
        variant="danger"
        small
        :action="remove"
      >
        <template #icon><Trash2 aria-hidden="true" /></template>
      </ActionDialog>
    </div>
    <RoutineRuns v-if="history" :id="routine.id" />
    <SettingsDialog v-model:open="editing" title="Change the routine" description="It counts from the next run on.">
      <RoutineForm :routine="routine" @saved="editing = false">
        <button type="button" class="button ghost" @click="editing = false">Cancel</button>
      </RoutineForm>
    </SettingsDialog>
  </article>
</template>

<style scoped>
.routine header { flex-wrap: wrap; }
.name { font-size: 16px; overflow-wrap: anywhere; }
.description { white-space: pre-line; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.folder { font-size: 11px; flex-wrap: nowrap; }
.folder svg { width: 14px; height: 14px; flex: none; }
.folder .mono { overflow-wrap: anywhere; }
</style>

<script setup lang="ts">
import type { SnapshotWorker } from '@ai-office/contract';
import { CircleOff, Pause, Play, RefreshCw } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useAction } from '@/lib/action';
import { waitLabel, workerLook, type Role } from '@/lib/states';
import ActionDialog from './ActionDialog.vue';
import ErrorNote from './ErrorNote.vue';
import RoleBadge from './RoleBadge.vue';
import StateBadge from './StateBadge.vue';
import WorkerModel from './WorkerModel.vue';

const props = defineProps<{
  worker: SnapshotWorker;
  projectName?: string | undefined;
  /** Its name and state are shown beside the card already. */
  unnamed?: boolean;
}>();

// A daemon older than this page sends no role
const role = computed<Role>(() => props.worker.role ?? 'worker');
const look = computed(() => workerLook(props.worker.status));
const initials = computed(() =>
  props.worker.name
    .split(/[\s-]+/)
    .map(part => part.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase()
);

const { busy, error, run } = useAction();
const stale = [keys.snapshot, keys.status];
const pause = () => run(() => api.postWorkersByIdPause(props.worker.id), stale);
const resume = () => run(() => api.postWorkersByIdResume(props.worker.id), stale);
const terminate = () => api.postWorkersByIdTerminate(props.worker.id);

/** What came of a reload, or of another model. */
const outcome = ref<string | undefined>();
async function reload() {
  outcome.value = undefined;
  const { moved } = await api.postWorkersByIdReload(props.worker.id);
  outcome.value = moved
    ? `It works from the latest version of its template and playbooks from its next turn on. Its model stays ${props.worker.model}.`
    : 'It already has the latest version of its template and playbooks.';
}
</script>

<template>
  <article class="panel worker" :class="`tone-${look.tone}`">
    <div v-if="!unnamed" class="top">
      <div class="avatar" :class="role === 'project_manager' ? 'tone-accent' : 'tone-ok'" aria-hidden="true">
        {{ initials }}
      </div>
      <div class="who">
        <b class="display">{{ worker.name }}</b>
        <div class="muted mono id">{{ worker.id }}</div>
      </div>
      <StateBadge :look="look" :state="worker.status" />
    </div>
    <div class="row">
      <RoleBadge :role="role" :position="worker.position" />
      <span v-if="worker.lead" class="badge tone-accent">Lead</span>
      <span v-if="worker.queueDepth" class="badge tone-muted" title="Messages in its queue">
        {{ worker.queueDepth }} queued
      </span>
    </div>
    <dl class="facts">
      <template v-if="worker.projectId">
        <dt>Project</dt>
        <dd>
          <RouterLink :to="`/projects/${worker.projectId}`">{{ projectName ?? worker.projectId }}</RouterLink>
          <span v-if="worker.workstream" class="muted"> · {{ worker.workstream }}</span>
        </dd>
      </template>
      <template v-if="unnamed"><dt>ID</dt><dd class="mono">{{ worker.id }}</dd></template>
      <dt>Model</dt>
      <dd class="mono">{{ worker.backend }} / {{ worker.model }}</dd>
      <template v-if="worker.waitReason">
        <dt>{{ look.label }}</dt>
        <dd>{{ waitLabel(worker.waitReason) }}</dd>
      </template>
    </dl>
    <ErrorNote :error="error" />
    <p v-if="outcome" class="muted" role="status">{{ outcome }}</p>
    <div v-if="may('approve') && worker.status !== 'terminated'" class="row">
      <button
        v-if="worker.status === 'paused'"
        class="button small"
        type="button"
        :disabled="busy"
        @click="resume"
      >
        <Play aria-hidden="true" />Resume
      </button>
      <button v-else class="button small" type="button" :disabled="busy" @click="pause">
        <Pause aria-hidden="true" />Pause
      </button>
      <WorkerModel v-if="may('admin')" :worker="worker" @moved="outcome = $event" />
      <ActionDialog
        label="Reload"
        :title="`Reload ${worker.name}?`"
        description="It moves to the latest version of its position's template from its next turn on. It keeps its work, its history and its model, also if the template names another."
        small
        :action="reload"
      >
        <template #icon><RefreshCw aria-hidden="true" /></template>
      </ActionDialog>
      <ActionDialog
        label="Terminate"
        :title="`Terminate ${worker.name}?`"
        description="It stops at once and leaves its team. This can't be undone."
        variant="danger"
        small
        :action="terminate"
      >
        <template #icon><CircleOff aria-hidden="true" /></template>
      </ActionDialog>
    </div>
  </article>
</template>

<style scoped>
.worker { display: grid; gap: 10px; align-content: start; }
[data-style='cyber'] .worker { border-left: 3px solid var(--c-fill); }
.top { display: grid; grid-template-columns: 40px minmax(0, 1fr) auto; gap: 10px; align-items: center; }
.avatar {
  width: 40px; height: 40px; display: grid; place-items: center; border-radius: 50%;
  background: var(--c-fill); color: var(--c-on); font-family: var(--font-display); font-weight: 700;
  border: 1px solid var(--c-fg);
}
[data-style='retro'] .avatar { border-radius: var(--radius); }
.who b { font-size: 15px; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.id { font-size: 10px; line-height: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.facts { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 10px; margin: 0; font-size: 12px; }
.facts dt { color: var(--text-muted); }
.facts dd { margin: 0; overflow-wrap: anywhere; }
</style>

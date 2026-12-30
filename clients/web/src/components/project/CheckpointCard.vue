<script setup lang="ts">
/** A checkpoint that waits for the user: what it is about, what changed, and the answers to it. */
import { Check, Flag, GitCompare, Pause, PenLine } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useCheckpoints, useSavePoints } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { answers } from '@/lib/drafts';
import FileChanges from './FileChanges.vue';

const props = defineProps<{ projectId: string; id: string; /** Its project's name, where that isn't clear. */ project?: string | undefined; /** Its project is paused: it goes on once that is resumed. */ paused?: boolean }>();

const all = useCheckpoints(() => props.projectId);
const checkpoint = computed(() => all.data.value?.find(c => c.id === props.id));
const waits = computed(() => checkpoint.value?.status === 'waiting');

/** Only looked up once asked for. */
const looking = ref(false);
const points = useSavePoints(() => props.projectId, looking);
const usable = computed(() => (points.data.value ?? []).filter(p => p.error === undefined));
const range = computed(() => {
  const { since, savePoint } = checkpoint.value ?? {};
  return since === undefined || savePoint === undefined ? undefined : { from: since, to: savePoint };
});

const asking = ref(false);
/** Kept with the answers being written, until it is sent. */
const draft = computed(() => `checkpoint-${props.projectId}-${props.id}`);
const { busy, error, run } = useAction();
const stale = computed(() => [keys.project(props.projectId), keys.projects, keys.snapshot, keys.inbox]);
/** An answer is for what is shown here: the office refuses it when that was reached again. */
const seen = () => ({ reachedAt: checkpoint.value?.reachedAt });
const approve = () => run(() => api.postProjectsByIdCheckpointsByCheckpointApprove(props.projectId, props.id, seen()), stale.value);
const stop = () => run(() => api.postProjectsByIdCheckpointsByCheckpointStop(props.projectId, props.id, seen()), stale.value);
async function ask() {
  const { projectId, id } = props;
  const key = draft.value;
  const change = (answers[key] ?? '').trim();
  if (busy.value || change === '') return;
  if (await run(() => api.postProjectsByIdCheckpointsByCheckpointChange(projectId, id, { change, ...seen() }), stale.value)) {
    delete answers[key];
    asking.value = false;
  }
}
</script>

<template>
  <article class="panel stack-3 checkpoint">
    <header>
      <Flag aria-hidden="true" class="icon" />
      <h3 class="grow">
        <span class="muted">Checkpoint {{ id }}<template v-if="project"> of <RouterLink :to="`/projects/${projectId}`">{{ project }}</RouterLink></template></span>
        <template v-if="checkpoint"><br />{{ checkpoint.text }}</template>
      </h3>
      <RelTime v-if="checkpoint?.reachedAt" class="muted" :at="checkpoint.reachedAt" />
    </header>
    <ErrorNote :error="all.error.value" />
    <template v-if="checkpoint">
      <p v-if="!waits" class="muted">This doesn’t wait for you any more.</p>
      <template v-else>
        <p v-if="checkpoint.reason" class="muted">Why here: {{ checkpoint.reason }}</p>
        <p>
          The work is ready to look at<template v-if="checkpoint.after.length"> ({{ checkpoint.after.join(', ') }})</template>.
          <template v-if="checkpoint.needs.length">{{ checkpoint.needs.join(', ') }} came along, as that builds on {{ checkpoint.needs.length === 1 ? 'it' : 'them' }}.</template>
          <template v-if="checkpoint.holds.length">{{ checkpoint.holds.join(', ') }} {{ checkpoint.holds.length === 1 ? 'waits' : 'wait' }} for your answer.</template>
        </p>
        <div>
          <button v-if="range" type="button" class="button small" :aria-expanded="looking" @click="looking = !looking">
            <GitCompare aria-hidden="true" />{{ looking ? 'Hide what changed' : 'See what changed' }}
          </button>
          <p v-else class="muted">The office has no files from before to compare with.</p>
        </div>
        <template v-if="looking && range">
          <ErrorNote :error="points.error.value" />
          <FileChanges v-if="usable.length" :key="`${range.from}-${range.to}`" :project-id="projectId" :points="usable" :first="range" />
          <p v-else-if="points.isLoading.value" class="muted" role="status">Looking at the files…</p>
          <p v-else class="muted">There is nothing to compare with.</p>
        </template>
        <template v-if="may('approve')">
          <form v-if="asking" class="stack-3" @submit.prevent="ask">
            <label class="field">
              <span class="label">What should change?</span>
              <textarea v-model="answers[draft]" class="textarea" rows="3" maxlength="20000" />
            </label>
            <p v-if="checkpoint.kind === 'cost'" class="muted">The team makes the change, and goes on with the rest. You are not asked about this amount again.</p>
            <p v-else class="muted">The team makes the change first. Then you look again, before the rest goes on.</p>
            <div class="row">
              <button type="submit" class="button primary" :disabled="busy || !(answers[draft] ?? '').trim()">Ask for this change</button>
              <button type="button" class="button ghost" @click="asking = false">Cancel</button>
            </div>
          </form>
          <div v-else class="row">
            <button type="button" class="button ok" :disabled="busy" @click="approve"><Check aria-hidden="true" />Approve</button>
            <button type="button" class="button" :disabled="busy" @click="asking = true"><PenLine aria-hidden="true" />Ask for a change</button>
            <button v-if="!paused" type="button" class="button ghost" :disabled="busy" @click="stop"><Pause aria-hidden="true" />Pause the project</button>
          </div>
          <p v-if="paused" class="muted">The project is paused: it goes on once you resume it.</p>
          <ErrorNote :error="error" />
        </template>
      </template>
    </template>
  </article>
</template>

<style scoped>
.checkpoint { border-color: var(--highlight-fg); grid-template-columns: minmax(0, 1fr); }
header { align-items: flex-start; }
.icon { width: 18px; height: 18px; flex: none; color: var(--highlight-fg); }
h3 { overflow-wrap: anywhere; }
h3 .muted { font-size: 12px; font-weight: 400; }
p { margin: 0; overflow-wrap: anywhere; }
</style>

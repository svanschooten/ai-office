<script setup lang="ts">
/** Adds a routine, or changes one. What is typed for a new one stays until it is added (lib/drafts.ts). */
import type { Routine } from '@svanschooten/ai-office-contract';
import { Plus, X } from '@lucide/vue';
import { computed, reactive } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useAction } from '@/lib/action';
import { forgetNewRoutine, newRoutine } from '@/lib/drafts';
import { useOfficeFiles } from '@/lib/office-files';
import { changesOf, dayName, planOf, typedOf, WEEK, whenOf } from '@/lib/routines';
import ErrorNote from '../ErrorNote.vue';
import FolderField from '../FolderField.vue';
import OfficeFilesNote from '../OfficeFilesNote.vue';
import OutsideFields from '../outside/OutsideFields.vue';
import TextRuleField from '../outside/TextRuleField.vue';
import LimitFields from '../project/LimitFields.vue';
import WorkerFields from '../WorkerFields.vue';

const props = defineProps<{ routine?: Routine | undefined }>();
const emit = defineEmits<{ saved: [] }>();
/** As it was when the form opened. */
const before = props.routine;
const form = before === undefined ? newRoutine : reactive(typedOf(before));
const { busy, error, run } = useAction();
const { held, accept } = useOfficeFiles(error, () => form.rootDirectory);

const checked = computed(() => planOf(form));
const problem = computed(() => ('problem' in checked.value ? checked.value.problem : undefined));
/** What still has to be filled in needs no remark. */
const remark = computed(() => (form.description.trim() && form.rootDirectory.trim() ? problem.value : undefined));

async function save() {
  if (busy.value || !('plan' in checked.value)) return;
  const { plan } = checked.value;
  const changes = before === undefined ? {} : changesOf(before, plan);
  if (before !== undefined && Object.keys(changes).length === 0) return emit('saved');
  const accepted = accept();
  const ok = await run(
    () => (before === undefined ? api.postRoutines({ ...plan, ...accepted }) : api.patchRoutinesById(before.id, { ...changes, ...accepted })),
    [keys.routines]
  );
  if (!ok) return;
  if (before === undefined) forgetNewRoutine();
  emit('saved');
}
</script>

<template>
  <form class="stack-3" novalidate @submit.prevent="save">
    <label class="field">
      <span class="label">What should be done</span>
      <textarea v-model="form.description" class="textarea" rows="4" required placeholder="Sum up what changed in this folder in weekly.md" />
    </label>
    <FolderField v-model="form.rootDirectory" label="Folder" :before="before?.rootDirectory" />

    <fieldset>
      <legend class="label">When</legend>
      <div class="stack">
        <select v-model="form.every" class="select" aria-label="On which days">
          <option value="day">Every day</option>
          <option value="workdays">Monday to Friday</option>
          <option value="week">Days of the week</option>
          <option value="month">Days of the month</option>
        </select>
        <div v-if="form.every === 'week'" class="row">
          <label v-for="day in WEEK" :key="day" class="day"><input v-model="form.weekdays" type="checkbox" :value="day" />{{ dayName(day) }}</label>
        </div>
        <label v-if="form.every === 'month'" class="field">
          <input v-model="form.monthDays" class="input mono" aria-label="Days of the month" placeholder="1, 15" />
          <span class="hint">31 is the last day of each month.</span>
        </label>
        <div class="row">
          <span v-for="(_, i) in form.at" :key="i" class="time">
            <input v-model="form.at[i]" class="input mono" type="time" :aria-label="form.at.length > 1 ? `Time ${i + 1}` : 'Time'" />
            <button v-if="form.at.length > 1" type="button" class="button small ghost" :aria-label="`Remove time ${i + 1}`" @click="form.at.splice(i, 1)"><X aria-hidden="true" /></button>
          </span>
          <button v-if="form.at.length < 24" type="button" class="button small" @click="form.at.push('')"><Plus aria-hidden="true" />Another time</button>
        </div>
        <p class="muted hint">
          <template v-if="'plan' in checked"><b>{{ whenOf(checked.plan.schedule) }}</b>, by</template><template v-else>By</template>
          the clock of the computer the office runs on. If it was off then, the run is done once when it is on again.
        </p>
      </div>
    </fieldset>

    <fieldset v-if="before === undefined">
      <legend class="label">Who does it</legend>
      <label class="kind"><input v-model="form.kind" type="radio" value="job" /><span><b>One worker</b><br />A small job, without a team or a plan.</span></label>
      <label class="kind"><input v-model="form.kind" type="radio" value="project" /><span><b>A team</b><br />A project. The office approves its team and plan for you, so it needs a limit. Checkpoints still wait for you.</span></label>
    </fieldset>

    <LimitFields v-model="form.limits" :label="form.kind === 'job' ? 'What each run may use (optional)' : 'What each run may use'" />
    <p v-if="form.kind === 'job'" class="muted hint">Without one, the office's limit for small jobs applies.</p>

    <details :open="before !== undefined">
      <summary>More choices</summary>
      <div class="stack-3 more">
        <label class="field">
          <span class="label">Name (optional)</span>
          <input v-model="form.name" class="input" maxlength="200" />
        </label>
        <WorkerFields v-if="form.kind === 'job'" v-model="form" />
        <TextRuleField v-model="form.textRule" />
        <OutsideFields v-model="form" :single="form.kind === 'job'" />
      </div>
    </details>

    <p v-if="remark" class="problem" role="alert">{{ remark }}</p>
    <OfficeFilesNote v-if="held.length > 0" :files="held" />
    <ErrorNote v-else :error="error" />
    <p v-if="before === undefined" class="muted hint">Adding it approves each run. Results and questions come in your inbox.</p>
    <div class="actions">
      <slot />
      <button class="button primary" type="submit" :disabled="busy || problem !== undefined">
        {{ held.length > 0 ? 'Use these files and ' : '' }}{{ before === undefined ? (held.length > 0 ? 'add it' : 'Add routine') : held.length > 0 ? 'save' : 'Save' }}
      </button>
    </div>
  </form>
</template>

<style scoped>
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
legend { padding: 0; margin-bottom: 6px; }
summary { cursor: pointer; font-size: 13px; }
.more { padding-top: var(--space-3); }
.day, .time { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; }
.time .input { width: auto; }
.kind { display: flex; align-items: flex-start; gap: var(--space-2); padding: 4px 0; font-size: 13px; }
.hint, .problem { margin: 0; font-size: 13px; }
.problem { color: var(--danger-fg); }
</style>

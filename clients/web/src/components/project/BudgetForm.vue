<script setup lang="ts">
/** Changes what a project may spend. Limits left as they are are not sent. */
import type { Project, ProjectBudget } from '@ai-office/contract';
import { computed, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { ENDED } from '@/lib/states';

const props = defineProps<{
  project: Pick<Project, 'id' | 'status' | 'budget'>;
  /** What applies now, with the office's own limits for those it lacks. */
  limit?: ProjectBudget | undefined;
}>();

type Field = 'cost' | 'tokens' | 'workerTokens';
const FIELDS: ReadonlyArray<{ id: Field; label: string; step: string }> = [
  { id: 'cost', label: 'Cost, in dollars', step: 'any' },
  { id: 'tokens', label: 'Tokens', step: '1' },
  { id: 'workerTokens', label: 'Tokens per worker', step: '1' },
];

/** What was typed, by field; the others follow the project. */
const typed = ref<Partial<Record<Field, string>>>({});
const textOf = (id: Field) => typed.value[id] ?? String(props.project.budget?.[id] ?? '');
const hintOf = (id: Field) => {
  const limit = props.limit?.[id];
  return props.project.budget?.[id] === undefined && limit !== undefined ? `${limit} by default` : 'No limit';
};
const changed = computed(() => FIELDS.filter(({ id }) => textOf(id).trim() !== String(props.project.budget?.[id] ?? '')));
const problem = computed(() => {
  for (const { id, label } of changed.value) {
    const text = textOf(id).trim();
    if (text === '') return `${label}: a limit can be changed, but not taken away.`;
    const n = Number(text);
    if (!(n > 0) || !Number.isFinite(n)) return `${label}: give a number above 0.`;
    if (id !== 'cost' && !Number.isSafeInteger(n)) return `${label}: give a whole number.`;
  }
  return undefined;
});

const { busy, error, run } = useAction();
async function save() {
  if (busy.value || problem.value !== undefined || changed.value.length === 0) return;
  const { id } = props.project;
  const budget = Object.fromEntries(changed.value.map(f => [f.id, Number(textOf(f.id))]));
  const saved = await run(
    () => api.putProjectsByIdBudget(id, budget),
    [keys.project(id), keys.projects, keys.snapshot, keys.usage]
  );
  if (saved) typed.value = {};
}
</script>

<template>
  <form v-if="may('approve') && !ENDED.includes(project.status)" class="stack budget-form" novalidate @submit.prevent="save">
    <div class="fields">
      <label v-for="{ id, label, step } in FIELDS" :key="id" class="field">
        <span class="label">{{ label }}</span>
        <input
          class="input mono"
          type="number"
          min="0"
          :step="step"
          :placeholder="hintOf(id)"
          :value="textOf(id)"
          @input="typed = { ...typed, [id]: ($event.target as HTMLInputElement).value }"
        />
      </label>
    </div>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <ErrorNote :error="error" />
    <div class="row">
      <button type="submit" class="button primary small" :disabled="busy || changed.length === 0 || problem !== undefined">Change budget</button>
    </div>
  </form>
</template>

<style scoped>
.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: var(--space-3); }
.problem { margin: 0; font-size: 13px; color: var(--danger-fg); }
</style>

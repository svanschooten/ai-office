<script setup lang="ts">
/** What to change in a completed project, and what that may use. */
import type { Project } from '@svanschooten/ai-office-contract';
import { computed, ref } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useUsage } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { limitOf, spentSoFar, withoutMore } from '@/lib/result';

const props = defineProps<{ project: Pick<Project, 'id'> }>();
const emit = defineEmits<{ asked: []; cancel: [] }>();
/** Kept by the button, for when the dialog is closed by mistake. */
const text = defineModel<string>('text', { required: true });

const usage = useUsage(() => props.project.id);
const typed = ref({ cost: '', tokens: '' });
const cost = computed(() => limitOf(typed.value.cost, false));
const tokens = computed(() => limitOf(typed.value.tokens, true));
const problem = computed(() =>
  cost.value.problem !== undefined ? `Dollars: ${cost.value.problem}` : tokens.value.problem !== undefined ? `Tokens: ${tokens.value.problem}` : undefined
);
const limited = computed(() => cost.value.value !== undefined || tokens.value.value !== undefined);

const { busy, error, run } = useAction();
async function ask() {
  const change = text.value.trim();
  if (busy.value || change === '' || problem.value !== undefined) return;
  const { id } = props.project;
  const more = {
    ...(cost.value.value === undefined ? {} : { cost: cost.value.value }),
    ...(tokens.value.value === undefined ? {} : { tokens: tokens.value.value }),
  };
  const asked = await run(
    () => api.postProjectsByIdChange(id, { change, ...(limited.value ? { more } : {}) }),
    [keys.project(id), keys.projects, keys.snapshot, keys.usage, keys.inbox]
  );
  if (asked) {
    text.value = '';
    emit('asked');
  }
}
</script>

<template>
  <form class="stack-3" novalidate @submit.prevent="ask">
    <label class="field">
      <span class="label">What should change?</span>
      <textarea v-model="text" class="textarea" rows="4" maxlength="20000" />
    </label>
    <fieldset>
      <legend class="label">What it may use, on top of what was spent (optional)</legend>
      <div class="limits">
        <label class="field"><span class="muted">Dollars</span><input v-model="typed.cost" class="input mono" type="text" inputmode="decimal" /></label>
        <label class="field"><span class="muted">Tokens</span><input v-model="typed.tokens" class="input mono" type="text" inputmode="numeric" /></label>
      </div>
    </fieldset>
    <p class="muted spent">
      <template v-if="usage.data.value">{{ spentSoFar(usage.data.value) }} <template v-if="!limited">{{ withoutMore(usage.data.value) }}</template></template>
    </p>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <ErrorNote :error="error ?? usage.error.value" />
    <div class="actions">
      <button type="button" class="button ghost" @click="emit('cancel')">Cancel</button>
      <button type="submit" class="button primary" :disabled="busy || text.trim() === '' || problem !== undefined">Ask for this change</button>
    </div>
  </form>
</template>

<style scoped>
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
legend { padding: 0; margin-bottom: 6px; }
.limits { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
.spent { margin: 0; font-size: 13px; }
.problem { margin: 0; font-size: 13px; color: var(--danger-fg); }
</style>

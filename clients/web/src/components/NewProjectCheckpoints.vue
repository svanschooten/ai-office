<script setup lang="ts">
/** The checkpoints a new project starts with: the office's default ones, or those chosen here. */
import { Plus, X } from '@lucide/vue';
import { computed, ref } from 'vue';
import CheckpointFields from '@/components/project/CheckpointFields.vue';
import { KINDS, nothingTyped, readCheckpoint, wordsOf } from '@/lib/checkpoints';
import { newProject as form } from '@/lib/drafts';

/** The first kind that isn't there yet. */
const next = () => ({ ...nothingTyped(), kind: KINDS.find(({ kind }) => !form.checkpoints?.some(c => c.kind === kind))?.kind ?? 'own' });
const typed = ref(next());
const read = computed(() => readCheckpoint(typed.value));
/** The office refuses the same one twice. */
const twice = computed(() => {
  const { value } = read.value;
  return value !== undefined && (form.checkpoints ?? []).some(c => wordsOf(c) === wordsOf(value));
});
function add() {
  const { value } = read.value;
  if (value === undefined || twice.value) return;
  form.checkpoints = [...(form.checkpoints ?? []), value];
  typed.value = next();
}
const drop = (at: number) => (form.checkpoints = form.checkpoints!.filter((_, i) => i !== at));
</script>

<template>
  <details :open="form.checkpoints !== undefined">
    <summary>Checkpoints: where you want to look before the work goes on</summary>
    <div class="stack-3">
      <label class="field">
        <span class="label">This project starts with</span>
        <select class="select" :value="form.checkpoints === undefined ? 'default' : 'own'" @change="form.checkpoints = ($event.target as HTMLSelectElement).value === 'own' ? [] : undefined">
          <option value="default">Those of the office’s settings, if any</option>
          <option value="own">Only those I add here</option>
        </select>
      </label>
      <template v-if="form.checkpoints">
        <p v-if="form.checkpoints.length === 0" class="muted">None yet.</p>
        <ul v-else>
          <li v-for="(c, i) in form.checkpoints" :key="wordsOf(c)">
            <span class="grow">{{ wordsOf(c) }}<span v-if="!c.approval" class="muted"> (only tells you)</span></span>
            <button type="button" class="button small ghost" :aria-label="`Remove: ${wordsOf(c)}`" @click="drop(i)"><X aria-hidden="true" /></button>
          </li>
        </ul>
        <div class="stack-3 one" role="group" aria-label="A checkpoint to add">
          <CheckpointFields v-model="typed" />
          <div class="row">
            <button type="button" class="button small" :disabled="read.value === undefined || twice" @click="add"><Plus aria-hidden="true" />Add checkpoint</button>
            <span v-if="twice" class="muted">You have this one already.</span>
          </div>
        </div>
      </template>
    </div>
  </details>
</template>

<style scoped>
summary { cursor: pointer; }
details[open] > summary { margin-bottom: var(--space-2); }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
li { display: flex; align-items: center; gap: var(--space-2); }
li .grow { min-width: 0; overflow-wrap: anywhere; }
p { margin: 0; }
.one { padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius); }
</style>

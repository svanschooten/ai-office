<script setup lang="ts">
/**
 * The first steps in an office without projects: a model, the sandbox, a
 * folder and the project. Any can be skipped, or opened again. On its own
 * page, and at the front door of the building.
 */
import type { Folder } from '@svanschooten/ai-office-contract';
import { computed, nextTick, reactive, ref, useTemplateRef } from 'vue';
import { may } from '@/api/client';
import FolderPicker from '@/components/FolderPicker.vue';
import FolderRemarks from '@/components/FolderRemarks.vue';
import NewProjectForm from '@/components/NewProjectForm.vue';
import { newProject } from '@/lib/drafts';
import type { StepState } from '@/lib/first-run';
import ModelCheck from './ModelCheck.vue';
import SandboxCheck from './SandboxCheck.vue';

const emit = defineEmits<{ created: [id: string] }>();

const TITLES = ['Connect a model', 'Check the sandbox', 'Choose a folder', 'Hand in a project'];
const open = ref(0);
const states = reactive<StepState[]>([undefined, undefined, undefined, undefined]);
const skipped = reactive(new Set<number>());

const picked = ref<Folder>();
/** As typed in the form since, if it was. */
const folder = computed(() => newProject.rootDirectory.trim());

function badge(step: number): { tone: string; label: string } | undefined {
  if (step === 2) return folder.value !== '' ? { tone: 'ok', label: 'Chosen' } : skipped.has(2) ? SKIPPED : undefined;
  if (states[step] === 'ok') return { tone: 'ok', label: 'Works' };
  if (skipped.has(step)) return SKIPPED;
  return states[step] === 'look' ? { tone: 'warn', label: 'Needs a look' } : undefined;
}
const SKIPPED = { tone: 'muted', label: 'Skipped' };

const headings = useTemplateRef<HTMLElement[]>('headings');
async function show(step: number) {
  open.value = step;
  await nextTick();
  headings.value?.[step]?.focus();
}
function next(skip: boolean) {
  if (skip) skipped.add(open.value);
  else skipped.delete(open.value);
  void show(open.value + 1);
}
function choose(found: Folder) {
  picked.value = found;
  newProject.rootDirectory = found.path;
  next(false);
}
</script>

<template>
  <ol class="steps">
    <li v-for="(title, step) in TITLES" :key="title" class="panel stack-3">
      <h2>
        <button ref="headings" type="button" :aria-expanded="open === step" @click="show(step)">
          <span class="number" aria-hidden="true">{{ step + 1 }}</span>
          <span class="grow">{{ title }}</span>
          <span v-if="badge(step)" class="badge" :class="`tone-${badge(step)!.tone}`">{{ badge(step)!.label }}</span>
        </button>
      </h2>
      <!-- The checks run while another step is open, so that their badges are there -->
      <div v-if="step === 0" v-show="open === 0">
        <ModelCheck v-if="may('admin')" v-model:state="states[0]" />
        <p v-else class="muted">Seeing or changing the model takes a token with the <code>admin</code> scope.</p>
      </div>
      <div v-else-if="step === 1" v-show="open === 1"><SandboxCheck v-model:state="states[1]" /></div>
      <template v-else-if="step === 2">
        <template v-if="open === 2">
          <p class="muted">Where the project's files are, or will be, on the office's machine. A new folder gets git.</p>
          <FolderPicker :start="folder || undefined" @choose="choose" @close="next(true)" />
        </template>
        <template v-else-if="folder">
          <p class="mono path">{{ folder }}</p>
          <FolderRemarks v-if="picked?.path === folder" :folder="picked" />
        </template>
      </template>
      <template v-else-if="open === 3">
        <p class="muted">
          Tell the CEO what you want done. It analyzes the project, may ask you questions, and proposes a team for you to
          approve.
        </p>
        <NewProjectForm @created="emit('created', $event)" />
      </template>
      <div v-if="open === step && step < 3" class="actions">
        <button v-if="states[step] === 'ok'" type="button" class="button primary" @click="next(false)">Next</button>
        <button v-else type="button" class="button ghost" @click="next(true)">Skip this step</button>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.steps { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); }
.steps > li { min-width: 0; }
h2 { margin: 0; }
h2 button { width: 100%; display: flex; align-items: center; gap: var(--space-2); padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.number { flex: none; width: 26px; height: 26px; display: grid; place-items: center; border: 1px solid var(--border-strong); border-radius: 50%; font-size: 13px; }
[aria-expanded='true'] .number { background: var(--accent-fill); color: var(--accent-on); border-color: transparent; }
.path { overflow-wrap: anywhere; }
</style>

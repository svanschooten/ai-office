<script setup lang="ts">
/** A project's folder on the daemon's machine: typed, or picked by looking around there. Sits inside a form. */
import type { Folder } from '@svanschooten/ai-office-contract';
import { FolderSearch } from '@lucide/vue';
import { computed, ref } from 'vue';
import FolderPicker from './FolderPicker.vue';
import FolderRemarks from './FolderRemarks.vue';

const props = defineProps<{
  label: string;
  /** The folder it had: looking around starts above it, as it may be gone. */
  before?: string | undefined;
}>();
const folder = defineModel<string>({ required: true });
const start = computed(() => {
  const typed = folder.value.trim();
  return (typed === props.before ? typed.replace(/\/[^/]*$/, '') : typed) || undefined;
});

const picking = ref(false);
/** The one that was picked: what is wrong with it stays in sight, until another is typed. */
const picked = ref<Folder>();
function choose(chosen: Folder) {
  picked.value = chosen;
  folder.value = chosen.path;
  picking.value = false;
}
</script>

<template>
  <label class="field">
    <span class="label">{{ label }}</span>
    <input v-model="folder" class="input mono" required placeholder="/home/you/projects/site" spellcheck="false" />
    <span class="hint">
      The project's folder on the daemon's machine, as an absolute path. It
      must be inside a workspace root the daemon allows.
    </span>
  </label>
  <FolderPicker v-if="picking" :start="start" @choose="choose" @close="picking = false" />
  <div v-else>
    <button type="button" class="button" @click="picking = true"><FolderSearch aria-hidden="true" />Choose a folder</button>
  </div>
  <FolderRemarks v-if="!picking && picked?.path === folder.trim()" :folder="picked" />
</template>

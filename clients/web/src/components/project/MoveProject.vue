<script setup lang="ts">
/** Gives a project the folder its user moved it to. The office moves no files, and it has to be paused. */
import type { Project } from '@svanschooten/ai-office-contract';
import { FolderInput } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import FolderField from '@/components/FolderField.vue';
import OfficeFilesNote from '@/components/OfficeFilesNote.vue';
import SettingsDialog from '@/components/settings/SettingsDialog.vue';
import { useAction } from '@/lib/action';
import { useOfficeFiles } from '@/lib/office-files';
import { UNDER_WAY } from '@/lib/states';
import ProjectPause from './ProjectPause.vue';

const props = defineProps<{
  project: Pick<Project, 'id' | 'name' | 'status' | 'rootDirectory'>;
  small?: boolean;
}>();

const open = ref(false);
const folder = ref('');
const pauseError = ref<unknown>(null);
const { busy, error, run } = useAction();
const { held, accept } = useOfficeFiles(error, () => folder.value);
const underWay = computed(() => UNDER_WAY.includes(props.project.status));

function show() {
  folder.value = props.project.rootDirectory;
  error.value = null;
  pauseError.value = null;
  open.value = true;
}

async function move() {
  const { id } = props.project;
  const accepted = accept();
  const ok = await run(
    () => api.patchProjectsById(id, { rootDirectory: folder.value.trim(), ...accepted }),
    [keys.project(id), keys.projects, keys.snapshot, keys.folders]
  );
  if (ok) open.value = false;
}
</script>

<template>
  <button
    v-if="may('approve') && project.status !== 'archived'"
    type="button"
    class="button"
    :class="{ small }"
    @click="show"
  >
    <FolderInput aria-hidden="true" />Change folder
  </button>
  <SettingsDialog
    v-model:open="open"
    :title="`Change the folder of ${project.name ?? project.id}`"
    description="The office moves no files. First move or copy the folder yourself, with .ai-office in it, then say here where it is. Its workers, tasks and plan stay."
  >
    <div v-if="underWay" class="stack-3">
      <p>This project is under way. Pause it first, so that nobody works in the old folder.</p>
      <ErrorNote :error="pauseError" />
      <div class="actions">
        <button type="button" class="button ghost" @click="open = false">Cancel</button>
        <ProjectPause :project="project" @failed="pauseError = $event" />
      </div>
    </div>
    <form v-else class="stack-3" @submit.prevent="move">
      <FolderField v-model="folder" label="New folder" :before="project.rootDirectory" />
      <OfficeFilesNote v-if="held.length > 0" :files="held" />
      <ErrorNote v-else :error="error" />
      <div class="actions">
        <button type="button" class="button ghost" @click="open = false">Cancel</button>
        <button
          class="button primary"
          type="submit"
          :disabled="busy || ['', project.rootDirectory].includes(folder.trim())"
        >
          {{ held.length > 0 ? 'Use these files and change' : 'Change folder' }}
        </button>
      </div>
    </form>
  </SettingsDialog>
</template>

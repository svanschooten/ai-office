<script setup lang="ts">
/** Gives a project the folder its user moved it to. The office moves no files, and it has to be paused. */
import type { Project } from '@svanschooten/ai-office-contract';
import { FolderInput, TriangleAlert } from '@lucide/vue';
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
  project: Pick<Project, 'id' | 'name' | 'kind' | 'status' | 'rootDirectory'>;
  small?: boolean;
}>();

const open = ref(false);
const folder = ref('');
const pauseError = ref<unknown>(null);
const { busy, error, run } = useAction();
const { held, accept } = useOfficeFiles(error, () => folder.value);
/** The folder that was found to lack the project's `.ai-office`, which is told before it is taken. */
const without = ref('');
const lacking = computed(() => without.value !== '' && without.value === folder.value.trim());
const underWay = computed(() => UNDER_WAY.includes(props.project.status));

function show() {
  folder.value = props.project.rootDirectory;
  error.value = null;
  pauseError.value = null;
  without.value = '';
  open.value = true;
}

async function move() {
  const { id } = props.project;
  const rootDirectory = folder.value.trim();
  const told = lacking.value;
  const accepted = accept();
  let moved = false;
  await run(async () => {
    // A small job keeps nothing in its folder
    if (!told && props.project.kind !== 'job') {
      // What is wrong with the folder itself, the daemon says when it is sent
      const found = await api.getFolders({ path: rootDirectory }).catch(() => undefined);
      if (found !== undefined && found.refused === undefined && found.holds !== id) {
        without.value = rootDirectory;
        return;
      }
    }
    await api.patchProjectsById(id, { rootDirectory, ...accepted });
    moved = true;
  }, [keys.project(id), keys.projects, keys.snapshot, keys.folders]);
  if (moved) open.value = false;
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
    :description="`The office moves no files. First move or copy the folder yourself${project.kind === 'job' ? '' : ', with .ai-office in it'}, then say here where it is. ${project.kind === 'job' ? 'Its worker stays' : 'Its workers, tasks and plan stay'}.`"
  >
    <div v-if="underWay" class="stack-3">
      <p>{{ project.kind === 'job' ? 'This job' : 'This project' }} is under way. Pause it first, so that nobody works in the old folder.</p>
      <ErrorNote :error="pauseError" />
      <div class="actions">
        <button type="button" class="button ghost" @click="open = false">Cancel</button>
        <ProjectPause :project="project" @failed="pauseError = $event" />
      </div>
    </div>
    <form v-else class="stack-3" @submit.prevent="move">
      <FolderField v-model="folder" label="New folder" :before="project.rootDirectory" />
      <div v-if="lacking" class="note tone-warn" role="alert">
        <TriangleAlert aria-hidden="true" />
        <span>
          This folder doesn't hold this project's <code>.ai-office</code>. Without it the project has no document or
          notes. Copy it there from <span class="mono old">{{ project.rootDirectory }}</span> first.
        </span>
      </div>
      <OfficeFilesNote v-if="held.length > 0" :files="held" />
      <ErrorNote v-else :error="error" />
      <div class="actions">
        <button type="button" class="button ghost" @click="open = false">Cancel</button>
        <button
          class="button primary"
          type="submit"
          :disabled="busy || ['', project.rootDirectory].includes(folder.trim())"
        >
          {{ held.length > 0 ? 'Use these files and change' : lacking ? 'Change anyway' : 'Change folder' }}
        </button>
      </div>
    </form>
  </SettingsDialog>
</template>

<style scoped>
.old { overflow-wrap: anywhere; }
</style>

<script setup lang="ts">
/** Describes a project and starts it. What is typed stays until it is sent (lib/drafts.ts). */
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useAction } from '@/lib/action';
import { filesOf, holding, sentAway, trayOf } from '@/lib/attachments';
import { forgetNewProject, newProject as form } from '@/lib/drafts';
import { useOfficeFiles } from '@/lib/office-files';
import { startOutside, unfinished } from '@/lib/outside';
import ErrorNote from './ErrorNote.vue';
import AttachFiles from './files/AttachFiles.vue';
import FolderField from './FolderField.vue';
import NewProjectCheckpoints from './NewProjectCheckpoints.vue';
import OfficeFilesNote from './OfficeFilesNote.vue';
import WithoutMemory from './memory/WithoutMemory.vue';
import OutsideFields from './outside/OutsideFields.vue';
import TextRuleField from './outside/TextRuleField.vue';

const emit = defineEmits<{ created: [id: string] }>();
const { busy, error, run } = useAction();
const { held, accept } = useOfficeFiles(error, () => form.rootDirectory);
const tray = trayOf('project');

async function create() {
  if (holding(tray)) return;
  const attached = filesOf(tray);
  // The button says so once they are listed
  const accepted = accept();
  let id: string | undefined;
  const ok = await run(async () => {
    const created = await api.postProjects({
      description: form.description.trim(),
      rootDirectory: form.rootDirectory.trim(),
      ...(form.name.trim() === '' ? {} : { name: form.name.trim() }),
      ...(form.checkpoints === undefined ? {} : { checkpoints: form.checkpoints }),
      ...(form.withoutMemory ? { withoutMemory: true } : {}),
      ...startOutside(form),
      ...accepted,
      ...attached,
    });
    id = created.projectId;
  }, [keys.projects, keys.snapshot]);
  if (id === undefined) return;
  sentAway(tray, attached);
  forgetNewProject();
  if (ok) emit('created', id);
}
</script>

<template>
  <form class="stack-3" @submit.prevent="create">
    <label class="field">
      <span class="label">Name (optional)</span>
      <input v-model="form.name" class="input" maxlength="200" />
    </label>
    <label class="field">
      <span class="label">What should be done</span>
      <textarea v-model="form.description" class="textarea" rows="5" required placeholder="Build a static site that…" />
    </label>
    <AttachFiles :tray="tray" :sent="{ for: 'project' }" :disabled="busy" />
    <FolderField v-model="form.rootDirectory" label="Folder" />
    <NewProjectCheckpoints />
    <WithoutMemory v-model="form.withoutMemory" />
    <TextRuleField v-model="form.textRule" />
    <OutsideFields v-model="form" />
    <OfficeFilesNote v-if="held.length > 0" :files="held" />
    <ErrorNote v-else :error="error" />
    <div class="actions">
      <slot />
      <button
        class="button primary"
        type="submit"
        :disabled="busy || holding(tray) || !form.description.trim() || !form.rootDirectory.trim() || unfinished(form.connections)"
      >
        {{ held.length > 0 ? 'Use these files and create' : 'Create project' }}
      </button>
    </div>
  </form>
</template>

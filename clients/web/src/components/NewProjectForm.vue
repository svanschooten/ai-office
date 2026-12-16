<script setup lang="ts">
/** Describes a project and starts it. What is typed stays until it is sent (lib/drafts.ts). */
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useAction } from '@/lib/action';
import { forgetNewProject, newProject as form } from '@/lib/drafts';
import ErrorNote from './ErrorNote.vue';

const emit = defineEmits<{ created: [id: string] }>();
const { busy, error, run } = useAction();

async function create() {
  let id: string | undefined;
  const ok = await run(async () => {
    const created = await api.postProjects({
      description: form.description.trim(),
      rootDirectory: form.rootDirectory.trim(),
      ...(form.name.trim() === '' ? {} : { name: form.name.trim() }),
    });
    id = created.projectId;
  }, [keys.projects, keys.snapshot]);
  if (id === undefined) return;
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
    <label class="field">
      <span class="label">Folder</span>
      <input v-model="form.rootDirectory" class="input mono" required placeholder="/home/you/projects/site" spellcheck="false" />
      <span class="hint">
        The project's folder on the daemon's machine, as an absolute path. It
        must be inside a workspace root the daemon allows.
      </span>
    </label>
    <ErrorNote :error="error" />
    <div class="actions">
      <slot />
      <button
        class="button primary"
        type="submit"
        :disabled="busy || !form.description.trim() || !form.rootDirectory.trim()"
      >
        Create project
      </button>
    </div>
  </form>
</template>

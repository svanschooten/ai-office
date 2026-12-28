<script setup lang="ts">
/** Describes a project and starts it. What is typed stays until it is sent (lib/drafts.ts). */
import { ApiRequestError, type Folder } from '@svanschooten/ai-office-contract';
import { FolderSearch, TriangleAlert } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useAction } from '@/lib/action';
import { forgetNewProject, newProject as form } from '@/lib/drafts';
import ErrorNote from './ErrorNote.vue';
import FolderPicker from './FolderPicker.vue';
import FolderRemarks from './FolderRemarks.vue';

const emit = defineEmits<{ created: [id: string] }>();
const { busy, error, run } = useAction();

const picking = ref(false);
/** The one that was picked: what is wrong with it stays in sight, until another is typed. */
const picked = ref<Folder>();
function choose(folder: Folder) {
  picked.value = folder;
  form.rootDirectory = folder.path;
  picking.value = false;
}

/** The folder the last refusal was about. */
const refused = ref('');

/** What that folder already holds that the office will follow, to agree to. */
const held = computed(() =>
  error.value instanceof ApiRequestError &&
  error.value.code === 'confirmation_required' &&
  refused.value === form.rootDirectory.trim()
    ? error.value.details
    : []
);

async function create() {
  // The button says so once they are listed
  const acceptOfficeFiles = held.value.length > 0;
  refused.value = form.rootDirectory.trim();
  let id: string | undefined;
  const ok = await run(async () => {
    const created = await api.postProjects({
      description: form.description.trim(),
      rootDirectory: form.rootDirectory.trim(),
      ...(form.name.trim() === '' ? {} : { name: form.name.trim() }),
      ...(acceptOfficeFiles ? { acceptOfficeFiles } : {}),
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
    <FolderPicker v-if="picking" :start="form.rootDirectory.trim() || undefined" @choose="choose" @close="picking = false" />
    <div v-else>
      <button type="button" class="button" @click="picking = true"><FolderSearch aria-hidden="true" />Choose a folder</button>
    </div>
    <FolderRemarks v-if="!picking && picked?.path === form.rootDirectory.trim()" :folder="picked" />
    <div v-if="held.length > 0" class="note tone-warn" role="alert">
      <TriangleAlert aria-hidden="true" />
      <div>
        This folder already holds files the office will follow. A position
        template can give workers tools and the network. Agents may have written
        them, so look at them first, and remove what you don't want.
        <ul class="held">
          <li v-for="file in held" :key="file.path + file.message">
            <span class="mono">{{ file.path }}</span> ({{ file.message }})
          </li>
        </ul>
      </div>
    </div>
    <ErrorNote v-else :error="error" />
    <div class="actions">
      <slot />
      <button
        class="button primary"
        type="submit"
        :disabled="busy || !form.description.trim() || !form.rootDirectory.trim()"
      >
        {{ held.length > 0 ? 'Use these files and create' : 'Create project' }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.held { margin: var(--space-2) 0 0; padding-left: var(--space-4); }
.held li { overflow-wrap: anywhere; }
</style>

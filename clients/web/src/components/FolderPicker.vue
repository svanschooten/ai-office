<script setup lang="ts">
/**
 * Looks around on the daemon's machine for a project's folder, or makes one.
 * Sits inside a form, so nothing in it may submit that.
 */
import type { Folder } from '@svanschooten/ai-office-contract';
import { CornerLeftUp, Folder as FolderIcon, FolderPlus } from '@lucide/vue';
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useFolder } from '@/api/queries';
import { useAction } from '@/lib/action';
import ErrorNote from './ErrorNote.vue';
import FolderRemarks from './FolderRemarks.vue';

const props = defineProps<{ start?: string | undefined }>();
const emit = defineEmits<{ choose: [folder: Folder]; close: [] }>();

/** Undefined is the first workspace root. */
const at = ref(props.start);
const folder = useFolder(at);
const { busy, error, run } = useAction();
const name = ref('');
/** Not while the folder just left is still the one shown: it would be made in there. */
const canMake = computed(() => !busy.value && name.value.trim() !== '' && !folder.isPlaceholderData.value);
const heading = useTemplateRef<HTMLElement>('heading');

async function go(path: string | undefined) {
  at.value = path;
  name.value = '';
  error.value = null;
  // The button that was pressed goes with the folder it was in
  await nextTick();
  heading.value?.focus();
}

async function make() {
  const above = folder.data.value;
  if (above === undefined || !canMake.value) return;
  let made: Folder | undefined;
  await run(async () => {
    made = await api.postFolders({ path: `${above.path}/${name.value.trim()}`, git: true });
  }, [keys.folders]);
  if (made !== undefined) await go(made.path);
}
</script>

<template>
  <section class="picker stack-3" aria-label="Choose a folder">
    <template v-if="folder.error.value">
      <ErrorNote :error="folder.error.value" />
      <div class="row">
        <button v-if="at !== undefined" type="button" class="button small" @click="go(undefined)">
          Start from the first folder
        </button>
        <button type="button" class="button ghost small" @click="emit('close')">Close</button>
      </div>
    </template>
    <template v-else-if="folder.data.value">
      <div class="row path">
        <button
          type="button"
          class="button small"
          :disabled="folder.data.value.parent === null"
          @click="go(folder.data.value.parent ?? undefined)"
        >
          <CornerLeftUp aria-hidden="true" />Up
        </button>
        <span ref="heading" class="mono grow" tabindex="-1" aria-live="polite">{{ folder.data.value.path }}</span>
      </div>
      <div v-if="folder.data.value.roots.length > 1" class="row roots">
        <span class="muted">Start from</span>
        <button v-for="root in folder.data.value.roots" :key="root" type="button" class="button small mono" @click="go(root)">
          {{ root }}
        </button>
      </div>
      <ul class="folders" aria-label="Folders">
        <li v-for="inside in folder.data.value.folders" :key="inside.name">
          <button type="button" @click="go(inside.path)">
            <FolderIcon aria-hidden="true" />
            <span class="mono grow">{{ inside.name }}</span>
            <span v-if="inside.project" class="muted">{{ inside.project.name ?? inside.project.id }}</span>
          </button>
        </li>
        <li v-if="folder.data.value.folders.length === 0" class="muted none">No folders in it.</li>
        <li v-if="folder.data.value.truncated" class="muted none">There are more. Type the path instead.</li>
      </ul>
      <div class="row">
        <input
          v-model="name"
          class="input mono grow"
          aria-label="Name of a new folder"
          placeholder="new-folder"
          spellcheck="false"
          maxlength="255"
          @keydown.enter.prevent="make"
        />
        <button type="button" class="button" :disabled="!canMake" @click="make">
          <FolderPlus aria-hidden="true" />New folder
        </button>
      </div>
      <ErrorNote :error="error" />
      <FolderRemarks :folder="folder.data.value" />
      <div class="row end">
        <button type="button" class="button ghost" @click="emit('close')">Close</button>
        <button
          type="button"
          class="button primary"
          :disabled="folder.data.value.refused !== undefined || folder.isPlaceholderData.value"
          @click="emit('choose', folder.data.value)"
        >
          Use this folder
        </button>
      </div>
    </template>
    <p v-else class="muted">Looking…</p>
  </section>
</template>

<style scoped>
.picker { border: 1px solid var(--border-strong); border-radius: var(--radius); padding: var(--space-3); }
.path .mono { overflow-wrap: anywhere; min-width: 0; }
.roots { flex-wrap: wrap; }
/* A long path would make the whole form wider than its dialog */
.roots .button { min-width: 0; white-space: normal; overflow-wrap: anywhere; text-align: left; }
.folders { list-style: none; margin: 0; padding: 0; max-height: 220px; overflow-y: auto; border: 1px solid var(--border); border-radius: var(--radius); }
.folders button { width: 100%; display: flex; align-items: center; gap: 8px; padding: 6px 10px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.folders button:hover { background: color-mix(in srgb, var(--text) 8%, transparent); }
.folders svg { width: 14px; height: 14px; flex: none; }
.folders .mono { overflow-wrap: anywhere; min-width: 0; }
.none { padding: 6px 10px; }
.row .input { min-width: 0; }
.end { justify-content: flex-end; }
</style>

<script setup lang="ts">
/** Opens a project's files in your own programs, for a browser on the office's computer. */
import type { Desktop } from '@svanschooten/ai-office-contract';
import { AppWindow, FolderOpen } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { useDesktop } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';

const props = defineProps<{
  projectId: string;
  /** A file or folder of the project; its own folder when left out. */
  path?: string | undefined;
  /** An editor can open it: it is a file. */
  isFile?: boolean;
  /** Open what changed between these instead, as a patch. */
  changes?: { from: string; to?: string | undefined } | undefined;
}>();

const desktop = useDesktop();
const here = computed<Desktop | undefined>(() => {
  const found = desktop.data.value;
  return may('admin') && found?.available && found.here ? found : undefined;
});
const editor = computed(() => here.value?.editors.find(e => e.id === here.value?.editor)?.name);
/** The one in the settings, when it isn't installed any more. */
const gone = computed(() => (editor.value === undefined ? here.value?.editor : undefined));

const { busy, error, run } = useAction();
const said = ref('');
watch(() => [props.path, props.changes], () => (said.value = ''));
const start = (open: () => Promise<{ program: string }>) =>
  run(async () => {
    said.value = '';
    said.value = `Opened in ${(await open()).program === 'file browser' ? 'the file browser' : editor.value}.`;
  });
const show = () => start(() => api.postProjectsByIdFilesShow(props.projectId, props.path === undefined ? {} : { path: props.path }));
const edit = () =>
  start(() =>
    props.changes === undefined
      ? api.postProjectsByIdFilesEdit(props.projectId, { path: props.path! })
      : api.postProjectsByIdChangesEdit(props.projectId, props.changes)
  );
</script>

<template>
  <template v-if="here">
    <button v-if="!changes" type="button" class="button small" :disabled="busy" @click="show"><FolderOpen aria-hidden="true" />{{ path === undefined ? 'Open the folder' : 'Show in its folder' }}</button>
    <button v-if="editor && (isFile || changes)" type="button" class="button small" :disabled="busy" @click="edit"><AppWindow aria-hidden="true" />{{ changes ? 'Open all in' : 'Open in' }} {{ editor }}</button>
    <span v-if="gone && (isFile || changes)" class="muted">The editor in the settings, {{ gone }}, wasn’t found on this computer. Choose another in the settings.</span>
    <span class="muted" role="status">{{ said }}</span>
    <ErrorNote :error="error" />
  </template>
</template>

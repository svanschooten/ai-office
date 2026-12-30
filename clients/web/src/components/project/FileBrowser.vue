<script setup lang="ts">
/** All files of a project, a folder at a time, now or as they were at a save point. */
import type { SavePoint } from '@svanschooten/ai-office-contract';
import { Download, File as FileIcon, Folder, Link2 } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api } from '@/api/client';
import { useFileText, useFiles } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import OnThisComputer from '@/components/OnThisComputer.vue';
import OpenHere from '@/components/project/OpenHere.vue';
import { useAction } from '@/lib/action';
import { LEFT_OUT, nameOf, pointName, saveFile, size, trail, visible } from '@/lib/files';

const props = defineProps<{ projectId: string; /** With files, oldest first. */ points: readonly SavePoint[] }>();

const folder = ref('');
/** The file that is open in it. */
const open = ref<string>();
/** Empty for the files as they are now. */
const at = ref('');
const when = computed(() => (at.value === '' ? {} : { at: at.value }));
function goTo(path: string) {
  folder.value = path;
  open.value = undefined;
}

const listing = useFiles(
  () => props.projectId,
  () => ({ ...when.value, ...(folder.value === '' ? {} : { folder: folder.value }) })
);
const text = useFileText(
  () => props.projectId,
  () => (open.value === undefined ? undefined : { ...when.value, path: open.value })
);

const ICONS = { folder: Folder, file: FileIcon, link: Link2 } as const;
const WHY = {
  large: 'It is too long to show here.',
  binary: 'It isn’t text.',
  link: 'It is a link to another file or folder.',
} as const;

const { busy, error, run } = useAction();
const save = (path: string) => run(async () => saveFile(await api.getProjectsByIdFilesDownload(props.projectId, { path, ...when.value })));
</script>

<template>
  <div class="stack-3 browser">
    <label class="field">
      <span>The files</span>
      <select v-model="at" class="select" @change="goTo('')">
        <option value="">As they are now</option>
        <option v-for="point in points" :key="point.id" :value="point.id">{{ pointName(point) }}</option>
      </select>
    </label>
    <nav class="trail mono" aria-label="Folder">
      <button type="button" class="link" :aria-current="folder === '' && open === undefined" @click="goTo('')">project</button>
      <template v-for="part in trail(folder)" :key="part.path">
        / <button type="button" class="link" :aria-current="part.path === folder && open === undefined" @click="goTo(part.path)">{{ visible(part.name) }}</button>
      </template>
      <template v-if="open"> / {{ visible(nameOf(open)) }}</template>
    </nav>
    <ErrorNote :error="listing.error.value ?? error" />

    <template v-if="open">
      <ErrorNote :error="text.error.value" />
      <p v-if="text.isLoading.value" class="muted" role="status">Loading…</p>
      <template v-if="text.data.value">
        <div class="row">
          <span class="muted">{{ size(text.data.value.size) }}</span>
          <span v-if="text.data.value.why">{{ WHY[text.data.value.why] }}</span>
          <button v-if="text.data.value.why !== 'link'" type="button" class="button small" :disabled="busy" @click="save(open)"><Download aria-hidden="true" />Download</button>
          <OpenHere v-if="at === '' && text.data.value.why !== 'link'" :project-id="projectId" :path="open" is-file />
        </div>
        <p v-if="text.data.value.text === ''" class="muted">It is empty.</p>
        <!-- eslint-disable-next-line vuejs-accessibility/no-noninteractive-tabindex -- to scroll it with the keys -->
        <pre v-else-if="text.data.value.text !== undefined" class="text" tabindex="0" :aria-label="visible(open)">{{ visible(text.data.value.text) }}</pre>
      </template>
    </template>

    <template v-else>
      <p v-if="listing.isLoading.value" class="muted" role="status">Looking at the files…</p>
      <template v-if="listing.data.value">
        <div v-if="at === ''" class="row"><OpenHere :project-id="projectId" :path="folder === '' ? undefined : folder" /></div>
        <p v-if="listing.data.value.count === 0" class="empty">There are no files here.</p>
        <ul v-else class="list">
          <li v-for="entry in listing.data.value.entries" :key="entry.path">
            <button type="button" class="line" @click="entry.type === 'folder' ? goTo(entry.path) : (open = entry.path)">
              <component :is="ICONS[entry.type]" aria-hidden="true" />
              <span class="mono path">{{ visible(nameOf(entry.path)) }}<template v-if="entry.type === 'folder'">/</template></span>
              <span class="muted">{{ entry.size === undefined ? (entry.type === 'link' ? 'link' : '') : size(entry.size) }}</span>
            </button>
          </li>
        </ul>
        <p v-if="listing.data.value.count > listing.data.value.entries.length" class="muted">And {{ listing.data.value.count - listing.data.value.entries.length }} more.</p>
        <div v-if="listing.data.value.leftOut.length" class="muted hidden">
          There, and not shown:
          <ul>
            <li v-for="file in listing.data.value.leftOut" :key="file.path"><span class="mono">{{ visible(file.path) }}</span> ({{ LEFT_OUT[file.why] }})</li>
          </ul>
        </div>
        <p class="muted">What a <span class="mono">.gitignore</span> leaves out isn’t here either. Agents wrote these files, so look at a program before you run it.</p>
        <OnThisComputer offer-only />
      </template>
    </template>
  </div>
</template>

<style scoped>
.browser { grid-template-columns: minmax(0, 1fr); }
.field { max-width: 480px; }
.select { min-width: 0; width: 100%; }
.trail { overflow-wrap: anywhere; }
.link { border: 0; padding: 2px; background: none; color: var(--accent-fg); font: inherit; cursor: pointer; text-decoration: underline; }
.link[aria-current='true'] { color: var(--text); text-decoration: none; }
.list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); border: 1px solid var(--border); border-radius: var(--radius); }
.list li + li { border-top: 1px solid var(--border); }
.line { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 10px; border: 0; background: none; color: var(--text); font: 400 13px/18px var(--font-ui); text-align: left; cursor: pointer; }
.line:hover { background: color-mix(in srgb, var(--accent-fill) 8%, transparent); }
.line svg { width: 14px; height: 14px; flex: none; color: var(--text-muted); }
.path { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.text { margin: 0; max-height: 65vh; overflow: auto; padding: var(--space-3); background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius); tab-size: 4; }
.row:empty { display: none; }
.hidden ul { margin: 4px 0 0; padding-left: var(--space-4); overflow-wrap: anywhere; }
p { margin: 0; }
</style>

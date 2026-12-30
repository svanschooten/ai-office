<script setup lang="ts">
/** What changed between two save points, or since one. A small change is shown, of a large one the numbers. */
import type { SavePoint } from '@svanschooten/ai-office-contract';
import { Download, RefreshCw } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { api } from '@/api/client';
import { useChanges, useFileChange } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import OpenHere from '@/components/project/OpenHere.vue';
import { useAction } from '@/lib/action';
import { count, diffLines, pointName, saveFile, visible } from '@/lib/files';

const props = defineProps<{
  projectId: string;
  /** With files, oldest first. */
  points: readonly SavePoint[];
  /** What to begin with; else all since the first. */
  first?: { from: string; to: string };
}>();

const known = (id: string | undefined) => props.points.find(p => p.id === id)?.id;
const from = ref(known(props.first?.from) ?? props.points[0]!.id);
/** Empty for the files as they are now. */
const to = ref(known(props.first?.to) ?? '');
const range = computed(() => ({ from: from.value, ...(to.value === '' ? {} : { to: to.value }) }));
/** Only what came after `from`. */
const later = computed(() => props.points.slice(props.points.findIndex(p => p.id === from.value) + 1));
watch(later, points => {
  if (!points.some(p => p.id === to.value)) to.value = '';
});

const changes = useChanges(() => props.projectId, range);
const files = computed(() => changes.data.value?.files ?? []);

const open = ref<string>();
watch(range, () => (open.value = undefined));
const chosen = computed(() => files.value.find(f => f.path === open.value));
const one = useFileChange(
  () => props.projectId,
  () => (chosen.value?.added === undefined ? undefined : { ...range.value, file: chosen.value.path })
);
const lines = computed(() => (one.data.value?.patch === undefined ? undefined : diffLines(one.data.value.patch)));

const SIGN = { added: 'tone-ok', changed: 'tone-info', removed: 'tone-danger' } as const;

const { busy, error, run } = useAction();
const savePatch = () => run(async () => saveFile(await api.getProjectsByIdChangesDownload(props.projectId, range.value)));
/** As it is after the change, or was before it went. */
const saveOne = () =>
  run(async () => {
    const { path, change } = chosen.value!;
    const at = change === 'removed' ? from.value : to.value;
    saveFile(await api.getProjectsByIdFilesDownload(props.projectId, { path, ...(at === '' ? {} : { at }) }));
  });
</script>

<template>
  <div class="stack-3 changes">
    <div class="fields">
      <label class="field">
        <span>Changed since</span>
        <select v-model="from" class="select">
          <option v-for="point in points" :key="point.id" :value="point.id">{{ pointName(point) }}</option>
        </select>
      </label>
      <label class="field">
        <span>Until</span>
        <select v-model="to" class="select">
          <option value="">Now</option>
          <option v-for="point in later" :key="point.id" :value="point.id">{{ pointName(point) }}</option>
        </select>
      </label>
    </div>
    <ErrorNote :error="changes.error.value ?? error" />
    <p v-if="changes.isLoading.value" class="muted" role="status">Looking at the files…</p>

    <template v-if="changes.data.value">
      <div class="row">
        <p class="grow">
          <template v-if="changes.data.value.count === 0">Nothing changed.</template>
          <template v-else>
            {{ count(changes.data.value.count, 'file') }}:
            <span class="mono plus">+{{ changes.data.value.added }}</span> <span class="mono minus">−{{ changes.data.value.removed }}</span> lines
          </template>
        </p>
        <button type="button" class="button small" :disabled="changes.isFetching.value" @click="changes.refetch()"><RefreshCw aria-hidden="true" />Look again</button>
        <button v-if="changes.data.value.count > 0" type="button" class="button small" :disabled="busy" @click="savePatch"><Download aria-hidden="true" />Download all as a patch</button>
        <OpenHere v-if="changes.data.value.count > 0" :project-id="projectId" :changes="range" />
      </div>

      <div v-if="changes.data.value.ignored" class="note tone-warn">
        <div>
          A <span class="mono">.gitignore</span> changed since the start: {{ changes.data.value.ignored.changed.map(visible).join(', ') }}.
          <template v-if="changes.data.value.ignored.count > 0">
            That hides {{ changes.data.value.ignored.atLeast ? 'at least ' : '' }}{{ count(changes.data.value.ignored.count, 'file') }}, which are not in this list:
            <ul>
              <li v-for="hidden in changes.data.value.ignored.hidden" :key="hidden.path"><span class="mono">{{ visible(hidden.path) }}</span><template v-if="hidden.path.endsWith('/')"> ({{ count(hidden.files, 'file') }})</template></li>
            </ul>
          </template>
        </div>
      </div>

      <ul class="list">
        <li v-for="file in files" :key="file.path">
          <button type="button" class="line" :aria-expanded="file.path === open" @click="open = file.path === open ? undefined : file.path">
            <span class="badge" :class="SIGN[file.change]">{{ file.change }}</span>
            <span class="mono path">{{ visible(file.path) }}</span>
            <span v-if="file.added === undefined" class="muted numbers">not text</span>
            <span v-else class="mono numbers"><span class="plus">+{{ file.added }}</span> <span class="minus">−{{ file.removed }}</span></span>
          </button>
          <div v-if="file.path === open" class="stack open">
            <ErrorNote :error="one.error.value" />
            <p v-if="one.isLoading.value" class="muted" role="status">Loading…</p>
            <p v-else-if="file.added === undefined" class="muted">It isn’t text, so there are no lines to show.</p>
            <p v-else-if="one.data.value?.patchTooLarge" class="muted">The change is too long to show here.</p>
            <p v-else-if="lines?.length === 0" class="muted">No lines changed: the file is empty, or only whether it can be run changed.</p>
            <!-- eslint-disable-next-line vuejs-accessibility/no-noninteractive-tabindex -- to scroll it with the keys -->
            <pre v-else-if="lines" class="diff" tabindex="0" :aria-label="`Changes in ${visible(file.path)}`"><span v-for="(line, i) in lines" :key="i" :class="line.kind">{{ line.text }}
</span></pre>
            <div class="row">
              <button type="button" class="button small" :disabled="busy" @click="saveOne"><Download aria-hidden="true" />Download {{ file.change === 'removed' ? 'it as it was' : 'the file' }}</button>
              <OpenHere v-if="to === '' && file.change !== 'removed'" :project-id="projectId" :path="file.path" is-file />
            </div>
          </div>
        </li>
      </ul>
      <p v-if="changes.data.value.count > files.length" class="muted">And {{ changes.data.value.count - files.length }} more. The patch has them all.</p>
    </template>
  </div>
</template>

<style scoped>
.changes, .open { grid-template-columns: minmax(0, 1fr); }
.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: var(--space-3); }
.field, .select { min-width: 0; width: 100%; }
.grow { flex: 1; margin: 0; }
.plus { color: var(--ok-fg); }
.minus { color: var(--danger-fg); }
.note ul { margin: 4px 0 0; padding-left: var(--space-4); }
.note { overflow-wrap: anywhere; }
.list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
.line {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 10px; cursor: pointer; text-align: left;
  background: none; color: var(--text); border: 1px solid var(--border); border-radius: var(--radius); font: 400 13px/18px var(--font-ui);
}
.line:hover { border-color: var(--border-strong); }
.path { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.numbers { white-space: nowrap; }
.open { padding: var(--space-2) 0 var(--space-3); }
.open p { margin: 0; }
.diff { margin: 0; max-height: 60vh; overflow: auto; background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius); padding: var(--space-2) 0; }
.diff span { display: block; min-width: max-content; padding: 0 var(--space-3); white-space: pre; tab-size: 4; }
.added { background: color-mix(in srgb, var(--ok-fill) 16%, transparent); }
.removed { background: color-mix(in srgb, var(--danger-fill) 16%, transparent); }
.place { color: var(--text-muted); }
</style>

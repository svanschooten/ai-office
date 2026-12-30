<script setup lang="ts">
/** A project's files: what changed since a save point, all there are, and putting them in the user's own git. */
import { computed, ref, watch } from 'vue';
import { useSavePoints } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import FileBrowser from '@/components/project/FileBrowser.vue';
import OwnGit from '@/components/project/OwnGit.vue';
import FileChanges from '@/components/project/FileChanges.vue';

const props = defineProps<{ projectId: string }>();

const points = useSavePoints(() => props.projectId);
/** Those that have files. */
const usable = computed(() => (points.data.value ?? []).filter(p => p.error === undefined));
const failed = computed(() => (points.data.value ?? []).find(p => p.error !== undefined)?.error);

const chosen = ref<'changes' | 'files' | 'git'>();
watch(() => props.projectId, () => (chosen.value = undefined));
const view = computed(() => chosen.value ?? (usable.value.length > 0 ? 'changes' : 'files'));
</script>

<template>
  <div class="files stack-3">
    <ErrorNote :error="points.error.value" />
    <template v-if="points.data.value">
      <div class="row" role="group" aria-label="What to show">
        <button type="button" class="button small" :aria-pressed="view === 'changes'" @click="chosen = 'changes'">What changed</button>
        <button type="button" class="button small" :aria-pressed="view === 'files'" @click="chosen = 'files'">All files</button>
        <button type="button" class="button small" :aria-pressed="view === 'git'" @click="chosen = 'git'">Your own git</button>
      </div>
      <FileBrowser v-if="view === 'files'" :key="projectId" :project-id="projectId" :points="usable" />
      <OwnGit v-else-if="view === 'git'" :key="`git-${projectId}`" :project-id="projectId" />
      <FileChanges v-else-if="usable.length > 0" :key="`changes-${projectId}`" :project-id="projectId" :points="usable" />
      <p v-else class="empty">
        <template v-if="failed">There is nothing to compare with: the office could not save the files. {{ failed }}</template>
        <template v-else>There is nothing to compare with yet. The office saves the files when you approve the plan, and each time a task is accepted.</template>
      </p>
    </template>
  </div>
</template>

<style scoped>
.files { grid-template-columns: minmax(0, 1fr); }
[aria-pressed='true'] { background: color-mix(in srgb, var(--accent-fill) 16%, transparent); border-color: var(--accent-fg); color: var(--accent-fg); }
</style>

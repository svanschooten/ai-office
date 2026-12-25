<script setup lang="ts">
/** The notes shelf: what the workers of each project wrote down for later. */
import { computed, ref, watch } from 'vue';
import { useNotes, useNotesOf } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import RelTime from '@/components/RelTime.vue';
import StateBadge from '@/components/StateBadge.vue';
import { dateTime } from '@/lib/format';
import { projectLook } from '@/lib/states';
import { projectsOf, type Building } from '../model';
import FoldLines from './FoldLines.vue';
import ProjectLines from './ProjectLines.vue';

const props = defineProps<{ building: Building; /** The project whose binder was clicked. */ first?: string | undefined }>();
const chosen = ref(props.first);
watch(() => props.first, id => (chosen.value = id));

const projects = computed(() => projectsOf(props.building));
const { notes: shelf, errors } = useNotesOf(() => projects.value.map(p => p.id));
const notesOf = (project: string) => shelf.value.get(project) ?? [];

/** Whose notes are open; of a project with one writer, those. */
const writer = ref<string | undefined>();
watch(
  () => [chosen.value, notesOf(chosen.value ?? '').length] as const,
  ([project, count], before) => {
    if (before !== undefined && before[0] === project && before[1] > 0) return;
    writer.value = project !== undefined && count === 1 ? notesOf(project)[0]!.id : undefined;
  },
  { immediate: true }
);
const text = useNotes(() => chosen.value, writer);

/** The office writes the time over each note, as machines do. */
const dated = (markdown: string) =>
  markdown.replace(/^## (\d{4}-\d\d-\d\dT[\d:.]+Z)$/gm, (_, at: string) => `## ${dateTime(at)}`);

function countOf(project: string): string {
  if (errors.value.has(project)) return "Can't be loaded";
  const notes = shelf.value.get(project);
  if (notes === undefined) return '…';
  return notes.length === 0 ? 'No notes' : `Notes of ${notes.length} ${notes.length === 1 ? 'worker' : 'workers'}`;
}
</script>

<template>
  <p v-if="projects.length === 0" class="empty">There is no project yet.</p>
  <ProjectLines v-else v-model="chosen" :projects="projects">
    <template #line="{ project }">
      <StateBadge :look="projectLook(project.status)" />
      <span class="kept" :class="errors.has(project.id) ? ['badge', 'tone-warn'] : { muted: notesOf(project.id).length === 0 }">{{ countOf(project.id) }}</span>
    </template>
    <template #default="{ project }">
      <ErrorNote :error="errors.get(project.id)" />
      <p v-if="shelf.has(project.id) && notesOf(project.id).length === 0" class="muted text">
        Nobody on this project wrote anything down. Workers can when the template of their position has the tool
        <code>write_note</code>.
      </p>
      <FoldLines v-model="writer" :lines="notesOf(project.id).map(n => ({ id: n.id, title: n.worker?.name ?? n.id }))">
        <template #line="{ at }">
          <span class="muted">{{ notesOf(project.id)[at]!.worker?.position }}</span>
          <span class="muted kept"><RelTime :at="notesOf(project.id)[at]!.updatedAt" /></span>
        </template>
        <ErrorNote :error="text.error.value" />
        <p v-if="text.isLoading.value" class="muted text">Loading…</p>
        <p v-if="text.data.value?.truncated" class="muted text">Only the last notes: the file in the project's folder has them all.</p>
        <MarkdownText v-if="text.data.value" :source="dated(text.data.value.markdown)" />
      </FoldLines>
    </template>
  </ProjectLines>
</template>

<style scoped>
.kept { margin-left: auto; white-space: nowrap; }
.text { margin: 0; }
</style>

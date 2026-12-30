<script setup lang="ts">
/** What the worker of a small job wrote when it handed it in last. */
import { computed } from 'vue';
import { useTasks } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import MarkdownText from '@/components/MarkdownText.vue';

const props = defineProps<{ projectId: string }>();
const tasks = useTasks(() => props.projectId);
const answer = computed(
  () =>
    (tasks.data.value ?? [])
      .filter(t => t.status === 'done')
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
      .at(-1)?.note
);
</script>

<template>
  <ErrorNote :error="tasks.error.value" />
  <MarkdownText v-if="answer" :source="answer" />
</template>

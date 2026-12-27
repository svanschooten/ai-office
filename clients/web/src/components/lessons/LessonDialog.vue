<script setup lang="ts">
/** Write a lesson: a new one, another text for one, or one text for several. */
import type { Lesson } from '@svanschooten/ai-office-contract';
import { ref, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import SettingsDialog from '@/components/settings/SettingsDialog.vue';
import { useAction } from '@/lib/action';
import { LESSON_LENGTH, oneLine } from '@/lib/lessons';

const props = defineProps<{
  /** None to add one, one to edit it, more to make them one. */
  lessons: readonly Lesson[];
  /** Whose lessons the page shows, besides the office's. */
  project: string | undefined;
  projectName: string | undefined;
  positions: readonly string[];
}>();
const open = defineModel<boolean>('open', { required: true });
const emit = defineEmits<{ saved: [] }>();

const text = ref('');
const position = ref('');
const { busy, error, run } = useAction();
watch(
  open,
  isOpen => {
    if (!isOpen) return;
    text.value = props.lessons.map(l => l.text).join(' ');
    position.value = props.lessons[0]?.position ?? '';
    error.value = null;
  },
  { immediate: true }
);

async function save() {
  const [first, ...more] = props.lessons;
  const written = oneLine(text.value);
  const saved = await run(() => {
    if (first !== undefined && more.length === 0) {
      return api.patchLessonsById(first.id, { text: written }, { project: props.project });
    }
    const level = first?.level ?? (props.project === undefined ? 'user' : 'project');
    return api.postLessons(
      { position: position.value, text: written, replaces: props.lessons.map(l => l.id) },
      { project: level === 'project' ? props.project : undefined }
    );
  }, [keys.lessons]);
  if (!saved) return;
  open.value = false;
  emit('saved');
}
</script>

<template>
  <SettingsDialog
    v-model:open="open"
    :title="lessons.length === 0 ? 'Add a lesson' : lessons.length === 1 ? 'Edit the lesson' : `Make one of ${lessons.length} lessons`"
    :description="
      lessons.length === 0
        ? `For ${projectName === undefined ? 'every project' : `${projectName} only`}. Workers in the position get it with their next task.`
        : lessons.length === 1
          ? 'Workers get the new text with their next task.'
          : 'Write one text that says it all: it takes the place of the ones you picked.'
    "
  >
    <form class="stack-3" @submit.prevent="save">
      <label v-if="lessons.length === 0" class="field">
        <span class="label">Position</span>
        <select v-model="position" class="select" required>
          <option value="" disabled>Choose one</option>
          <option v-for="id in positions" :key="id" :value="id">{{ id }}</option>
        </select>
      </label>
      <label class="field">
        <span class="label">Lesson</span>
        <textarea v-model="text" class="textarea" required />
        <span class="hint" :class="{ over: text.trim().length > LESSON_LENGTH }">
          {{ text.trim().length }} of at most {{ LESSON_LENGTH }} characters. A short example helps small models.
        </span>
      </label>
      <ErrorNote :error="error" />
      <div class="actions">
        <button class="button ghost" type="button" @click="open = false">Cancel</button>
        <button
          class="button primary"
          type="submit"
          :disabled="busy || position === '' || text.trim() === '' || text.trim().length > LESSON_LENGTH"
        >
          Save
        </button>
      </div>
    </form>
  </SettingsDialog>
</template>

<style scoped>
.over { color: var(--danger-fg); }
</style>

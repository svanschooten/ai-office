<script setup lang="ts">
/** A lesson workers get: where it is from, and what the user can do with it. */
import type { Lesson } from '@svanschooten/ai-office-contract';
import { Pencil } from '@lucide/vue';
import { may } from '@/api/client';
import ActionDialog from '@/components/ActionDialog.vue';

defineProps<{ lesson: Lesson; picked: boolean; remove: () => Promise<unknown> }>();
const emit = defineEmits<{ pick: []; edit: [] }>();
</script>

<template>
  <li class="lesson">
    <input
      v-if="may('approve')"
      type="checkbox"
      :checked="picked"
      :aria-label="`Pick: ${lesson.text}`"
      @change="emit('pick')"
    />
    <div class="grow text">
      <p :class="{ muted: !lesson.used }">{{ lesson.text }}</p>
      <p class="muted facts">
        {{ lesson.level === 'user' ? 'Every project' : 'This project' }}<template v-if="lesson.source"> · {{ lesson.source }}</template>
        <span v-if="!lesson.used" class="badge tone-warn" title="The position has more lessons than its limit">Not used</span>
      </p>
    </div>
    <div v-if="may('approve')" class="row">
      <button class="button small" type="button" @click="emit('edit')">
        <Pencil aria-hidden="true" />Edit
      </button>
      <ActionDialog
        label="Remove"
        title="Remove this lesson?"
        description="Workers no longer get it, and the office won't draft one much like it."
        variant="danger"
        small
        :action="remove"
      >
        <p class="quote">{{ lesson.text }}</p>
      </ActionDialog>
    </div>
  </li>
</template>

<style scoped>
.lesson { display: flex; align-items: flex-start; gap: var(--space-2); padding: 8px 0; }
.lesson + .lesson { border-top: 1px solid var(--border); }
[data-style='retro'] .lesson + .lesson { border-top: 0; }
.lesson input { margin-top: 4px; }
.text { min-width: 0; overflow-wrap: anywhere; }
.facts { font-size: 12px; }
</style>

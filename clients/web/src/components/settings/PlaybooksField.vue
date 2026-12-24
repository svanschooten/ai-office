<script setup lang="ts">
/** Pick from the office's playbooks. */
import { computed } from 'vue';
import { usePlaybooks } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import OptionsField from './OptionsField.vue';

defineProps<{ id: string; disabled?: boolean | undefined }>();
const chosen = defineModel<string[]>({ required: true });

const playbooks = usePlaybooks();
const options = computed(() =>
  (playbooks.data.value ?? []).map(p => ({ value: p.id, description: p.when }))
);
</script>

<template>
  <ErrorNote :error="playbooks.error.value" />
  <p v-if="playbooks.isLoading.value" class="muted">Loading…</p>
  <OptionsField v-else :id="id" v-model="chosen" :options="options" :disabled="disabled" />
</template>

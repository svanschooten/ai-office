<script setup lang="ts">
/**
 * Who does a small job, and with which model: both optional. Positions and
 * backends are the admin's to see; anyone else gets the usual worker.
 */
import { computed } from 'vue';
import { may } from '@/api/client';
import { usePositions } from '@/api/queries';
import BackendSelect from './BackendSelect.vue';
import ErrorNote from './ErrorNote.vue';
import ModelSelect from './ModelSelect.vue';

const form = defineModel<{ position: string; backend: string; model: string }>({ required: true });
const chooses = computed(() => may('admin'));
const known = usePositions(chooses);
/** Those that do the work themselves. */
const positions = computed(() =>
  [...(known.data.value?.values() ?? [])]
    .filter(p => p.role === 'worker' && p.id !== 'assistant')
    .sort((a, b) => a.name.localeCompare(b.name))
);
</script>

<template>
  <template v-if="chooses">
    <label class="field">
      <span class="label">Who does it</span>
      <select v-model="form.position" class="select">
        <option value="">The assistant</option>
        <option v-for="p in positions" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
    </label>
    <ErrorNote :error="known.error.value" />
    <div class="field">
      <span class="label">Backend and model</span>
      <BackendSelect v-model="form.backend" label="Backend" none="As the position has it" @update:model-value="form.model = ''" />
      <ModelSelect v-if="form.backend" v-model="form.model" :backend="form.backend" label="Model" />
    </div>
  </template>
</template>

<script setup lang="ts">
/** The routines: what comes up, each with its last run, and adding one. On its page and on the calendar in the building. */
import { Plus } from '@lucide/vue';
import { computed, ref } from 'vue';
import { may } from '@/api/client';
import { useRoutines } from '@/api/queries';
import ErrorNote from '../ErrorNote.vue';
import SettingsDialog from '../settings/SettingsDialog.vue';
import RoutineCard from './RoutineCard.vue';
import RoutineDays from './RoutineDays.vue';
import RoutineForm from './RoutineForm.vue';

const list = useRoutines();
const adding = ref(false);
/** Those that stopped first: they wait for the user. Then by what comes next, and those that are paused. */
const routines = computed(() =>
  [...(list.data.value ?? [])].sort(
    (a, b) =>
      Number(b.status === 'stopped') - Number(a.status === 'stopped') ||
      Number(b.status === 'on') - Number(a.status === 'on') ||
      (a.nextAt ?? '').localeCompare(b.nextAt ?? '') ||
      a.name.localeCompare(b.name)
  )
);
</script>

<template>
  <div class="stack-3">
    <div v-if="may('approve')" class="row">
      <button type="button" class="button primary" @click="adding = true"><Plus aria-hidden="true" />New routine</button>
    </div>
    <SettingsDialog v-model:open="adding" title="New routine" description="A small job or a project that starts by itself, at set times.">
      <RoutineForm @saved="adding = false">
        <button type="button" class="button ghost" @click="adding = false">Cancel</button>
      </RoutineForm>
    </SettingsDialog>
    <ErrorNote :error="list.error.value" />
    <p v-if="list.data.value && routines.length === 0" class="empty">
      No routines yet. One has a small job or a project done at set times, such as a summary every Monday.
    </p>
    <template v-else-if="routines.length > 0">
      <RoutineDays :routines="routines" />
      <div class="cards"><RoutineCard v-for="routine in routines" :key="routine.id" :routine="routine" /></div>
    </template>
  </div>
</template>

<style scoped>
.cards { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fill, minmax(min(440px, 100%), 1fr)); align-items: start; }
</style>

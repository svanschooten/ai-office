<script setup lang="ts">
/** Resumes, once the user agrees, the projects that a stop or crash of the office paused. Shows only while there are any. */
import { Pause, Play } from '@lucide/vue';
import { useQueryClient } from '@tanstack/vue-query';
import { computed } from 'vue';
import { api, describeError, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useProjects } from '@/api/queries';
import ActionDialog from '@/components/ActionDialog.vue';
import { pausedBecause } from '@/lib/states';

const projects = useProjects();
const client = useQueryClient();

const paused = computed(() => (projects.data.value ?? []).filter(p => p.status === 'paused'));
const byStop = computed(() => paused.value.filter(p => p.pauseReason === 'recovered_after_crash'));
const others = computed(() => paused.value.filter(p => p.pauseReason !== 'recovered_after_crash'));
const nameOf = (p: { id: string; name?: string | undefined }) => p.name ?? p.id;
const says = computed(() => (byStop.value.length === 1 ? '1 project is' : `${byStop.value.length} projects are`));

/** One that can't go on doesn't keep the others. */
async function resume() {
  const failed: string[] = [];
  for (const project of byStop.value.slice()) {
    try {
      await api.postProjectsByIdResume(project.id);
    } catch (error) {
      failed.push(`${nameOf(project)}: ${describeError(error)}`);
    }
  }
  for (const queryKey of [keys.projects, keys.snapshot, keys.status]) void client.invalidateQueries({ queryKey });
  if (failed.length > 0) throw new Error(`Not resumed: ${failed.join('; ')}`);
}
</script>

<template>
  <div v-if="byStop.length" class="note tone-paused">
    <Pause aria-hidden="true" />
    <span class="grow">{{ says }} paused, because the office stopped unexpectedly.</span>
    <ActionDialog
      v-if="may('approve')"
      :label="byStop.length === 1 ? 'Resume it' : 'Resume all'"
      :title="byStop.length === 1 ? 'Resume it?' : `Resume ${byStop.length} projects?`"
      description="A file can be half written, so look at them first if you can. They use their models again."
      confirm="Resume"
      small
      :action="resume"
    >
      <template #icon><Play aria-hidden="true" /></template>
      <ul>
        <li v-for="p in byStop" :key="p.id">{{ nameOf(p) }}</li>
      </ul>
      <template v-if="others.length">
        <p class="muted">These stay paused:</p>
        <ul>
          <li v-for="p in others" :key="p.id">{{ nameOf(p) }}, because {{ pausedBecause(p) ?? 'you paused it' }}</li>
        </ul>
      </template>
    </ActionDialog>
  </div>
</template>

<style scoped>
.note { align-items: center; flex-wrap: wrap; }
ul { margin: 0; padding-left: 20px; overflow-wrap: anywhere; }
p { margin: 0; }
</style>

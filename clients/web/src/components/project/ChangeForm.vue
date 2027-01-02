<script setup lang="ts">
/** What to change in a completed project, and what that may use. */
import type { Project } from '@svanschooten/ai-office-contract';
import { computed, ref } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useUsage } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import AttachFiles from '@/components/files/AttachFiles.vue';
import { useAction } from '@/lib/action';
import { filesOf, holding, sentAway, trayOf } from '@/lib/attachments';
import { limitsOf, spentSoFar, withoutMore } from '@/lib/result';
import LimitFields from './LimitFields.vue';

const props = defineProps<{ project: Pick<Project, 'id'> }>();
const emit = defineEmits<{ asked: []; cancel: [] }>();
/** Kept by the button, for when the dialog is closed by mistake. */
const text = defineModel<string>('text', { required: true });

const usage = useUsage(() => props.project.id);
const typed = ref({ cost: '', tokens: '' });
const limits = computed(() => limitsOf(typed.value));
const problem = computed(() => limits.value.problem);
const limited = computed(() => limits.value.limits !== undefined);

const { busy, error, run } = useAction();
const tray = computed(() => trayOf(`change ${props.project.id}`));
async function ask() {
  const change = text.value.trim();
  const files = tray.value;
  if (busy.value || holding(files) || change === '' || problem.value !== undefined) return;
  const attached = filesOf(files);
  const { id } = props.project;
  const more = limits.value.limits;
  const asked = await run(
    () => api.postProjectsByIdChange(id, { change, ...(more === undefined ? {} : { more }), ...attached }),
    [keys.project(id), keys.projects, keys.snapshot, keys.usage, keys.inbox]
  );
  if (asked) {
    sentAway(files, attached);
    text.value = '';
    emit('asked');
  }
}
</script>

<template>
  <form class="stack-3" novalidate @submit.prevent="ask">
    <label class="field">
      <span class="label">What should change?</span>
      <textarea v-model="text" class="textarea" rows="4" maxlength="20000" />
    </label>
    <AttachFiles :tray="tray" :sent="{ for: 'change', project: project.id }" :disabled="busy" />
    <LimitFields v-model="typed" label="What it may use, on top of what was spent (optional)" :problem="problem" />
    <p class="muted spent">
      <template v-if="usage.data.value">{{ spentSoFar(usage.data.value) }} <template v-if="!limited">{{ withoutMore(usage.data.value) }}</template></template>
    </p>
    <ErrorNote :error="error ?? usage.error.value" />
    <div class="actions">
      <button type="button" class="button ghost" @click="emit('cancel')">Cancel</button>
      <button type="submit" class="button primary" :disabled="busy || holding(tray) || text.trim() === '' || problem !== undefined">Ask for this change</button>
    </div>
  </form>
</template>

<style scoped>
.spent { margin: 0; font-size: 13px; }
</style>

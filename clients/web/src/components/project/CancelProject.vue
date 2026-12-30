<script setup lang="ts">
/** Calls a project off, once the user confirms it. Shows only while there is something to call off. */
import { CircleX } from '@lucide/vue';
import type { Project } from '@svanschooten/ai-office-contract';
import { useQueryClient } from '@tanstack/vue-query';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ActionDialog from '@/components/ActionDialog.vue';
import { CANCELLABLE } from '@/lib/states';

const props = defineProps<{ project: Pick<Project, 'id' | 'name' | 'kind' | 'status'>; small?: boolean }>();
const client = useQueryClient();

async function cancel() {
  const { id } = props.project;
  await api.postProjectsByIdCancel(id);
  for (const queryKey of [keys.project(id), keys.projects, keys.snapshot]) {
    void client.invalidateQueries({ queryKey });
  }
}
</script>

<template>
  <ActionDialog
    v-if="may('approve') && CANCELLABLE.includes(project.status)"
    :label="project.kind === 'job' ? 'Cancel job' : 'Cancel project'"
    :title="`Cancel ${project.name ?? project.id}?`"
    :description="`This can't be undone. Work stops, its ${project.kind === 'job' ? 'worker' : 'team'} is let go, and its open tasks and questions are closed. Its files and history stay.`"
    dismiss="Keep it"
    variant="danger"
    :small="small"
    :action="cancel"
  >
    <template #icon><CircleX aria-hidden="true" /></template>
  </ActionDialog>
</template>

<script setup lang="ts">
import type { StaffRequest } from '@svanschooten/ai-office-contract';
import { Check, UserPlus, X } from '@lucide/vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useAction } from '@/lib/action';
import ErrorNote from './ErrorNote.vue';
import RelTime from './RelTime.vue';
import RoleBadge from './RoleBadge.vue';

const props = defineProps<{ request: StaffRequest; showProject?: boolean }>();
const { busy, error, run } = useAction();

const answer = (approve: boolean) =>
  run(
    () =>
      approve
        ? api.postStaffRequestsByIdApprove(props.request.id)
        : api.postStaffRequestsByIdReject(props.request.id),
    [keys.staff, keys.project(props.request.projectId), keys.snapshot]
  );
</script>

<template>
  <article class="panel stack">
    <header>
      <UserPlus aria-hidden="true" class="icon" />
      <h3 class="grow">
        Staff request: {{ request.count }} × {{ request.positionId }}
        <template v-if="request.replaces">, replacing {{ request.replaces }}</template>
      </h3>
      <RelTime class="muted" :at="request.createdAt" />
    </header>
    <div class="row muted">
      <RoleBadge role="worker" :position="request.positionId" />
      <span v-if="request.lead" class="badge tone-accent">Lead</span>
      <span v-if="request.workstream">Workstream {{ request.workstream }}</span>
      <RouterLink v-if="showProject" :to="`/projects/${request.projectId}`">
        {{ request.projectId }}
      </RouterLink>
      <span>· asked by {{ request.requestedBy }}</span>
    </div>
    <p class="quote">{{ request.reason }}</p>
    <ErrorNote :error="error" />
    <div v-if="may('approve')" class="row">
      <button class="button ok" type="button" :disabled="busy" @click="answer(true)">
        <Check aria-hidden="true" />Approve
      </button>
      <button class="button danger" type="button" :disabled="busy" @click="answer(false)">
        <X aria-hidden="true" />Reject
      </button>
    </div>
  </article>
</template>

<style scoped>
.icon { width: 18px; height: 18px; color: var(--highlight-fg); }
</style>

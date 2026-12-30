<script setup lang="ts">
/** One message in full, and what can be done with it: as in the tray while it waits for the user. */
import { ArrowRight } from '@lucide/vue';
import { computed, ref, watchEffect } from 'vue';
import { useConnectionCalls, useInbox, useMessage, usePendingStaff, useProjects } from '@/api/queries';
import ConnectionCallCard from '@/components/connections/ConnectionCallCard.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import InboxList from '@/components/InboxList.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import RelTime from '@/components/RelTime.vue';
import { isCall } from '@/lib/chat';
import { isPassing, withoutDecisions } from '@/lib/inbox';
import { isJob, mailState, titleOf, useNames } from '../mail';
import { floorById, projectFloorId, type Building } from '../model';
import type { Target } from '../things';

const props = defineProps<{ id: string; building: Building }>();
const emit = defineEmits<{ go: [target: Target] }>();

const inbox = useInbox();
const projects = useProjects();
const staff = usePendingStaff();
const item = computed(() => inbox.data.value?.find(i => i.id === props.id));
/** It became a team or plan to approve while it was open: that is decided at the meeting table. */
const decision = computed(
  () => item.value !== undefined && withoutDecisions([item.value], projects.data.value ?? [], staff.data.value ?? []).length === 0
);
const passing = computed(() => isPassing(props));
const query = useMessage(() => props.id, () => inbox.data.value !== undefined && item.value === undefined && !passing.value);
const message = computed(() => query.data.value);
const { who, projectName } = useNames();
const calls = useConnectionCalls();
/** Stays a call once it is answered, and then says how it went. */
const callId = ref<string>();
watchEffect(() => {
  const waits = calls.data.value?.some(c => c.id === props.id);
  if (waits || (message.value?.id === props.id && isCall(message.value))) callId.value = props.id;
});
const floor = computed(() => {
  const project = message.value?.projectId;
  return project === undefined ? undefined : floorById(props.building, projectFloorId(project));
});
</script>

<template>
  <ConnectionCallCard v-if="callId === id" :id="id" :key="id" />
  <template v-else-if="decision">
    <p>This now waits for your decision.</p>
    <div v-if="item?.projectId" class="row">
      <button type="button" class="button small" @click="emit('go', { floor: projectFloorId(item.projectId), thing: 'plan' })">
        To the meeting table of {{ projectName(item.projectId) }}<ArrowRight aria-hidden="true" />
      </button>
    </div>
  </template>
  <InboxList v-else-if="item" inside :only="id" />
  <p v-else-if="passing && inbox.data.value" class="muted">This doesn’t wait for you any more.</p>
  <template v-else-if="message">
    <header class="stack">
      <h3>{{ titleOf(message) }}</h3>
      <div class="row muted">
        <span class="badge" :class="`tone-${mailState(message).tone}`">{{ mailState(message).label }}</span>
        <span>{{ who(message.from) }} → {{ who(message.to) }} · <RelTime :at="message.createdAt" /></span>
      </div>
    </header>
    <p v-if="isJob(message)" class="muted">A job the office gave itself.</p>
    <MarkdownText v-else :source="message.markdown" />
    <div v-if="floor" class="row">
      <button type="button" class="button small" @click="emit('go', { floor: floor.id })">
        To the floor of {{ projectName(message.projectId!) }}<ArrowRight aria-hidden="true" />
      </button>
    </div>
  </template>
  <ErrorNote v-else :error="inbox.error.value ?? query.error.value" />
</template>

<style scoped>
h3, p { margin: 0; overflow-wrap: anywhere; }
header .row { font-size: 12px; }
</style>

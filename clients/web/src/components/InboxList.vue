<script setup lang="ts">
/** What waits for the user: decisions, then messages to answer. The inbox page, and the tray in the building. */
import { computed } from 'vue';
import { LIST_CAP, useInbox, usePendingStaff, useProjects } from '@/api/queries';
import DecisionCard from '@/components/DecisionCard.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import InboxMessage from '@/components/InboxMessage.vue';
import StaffRequestCard from '@/components/StaffRequestCard.vue';
import CheckpointCard from '@/components/project/CheckpointCard.vue';
import { checkpointIn } from '@/lib/checkpoints';
import { withoutDecisions } from '@/lib/inbox';
import { AWAITS_USER } from '@/lib/states';

/** `inside` the building: a decision is made on its project's floor, so it emits that instead of leaving for the page. */
const props = defineProps<{ inside?: boolean; /** Just this item, by its id. */ only?: string }>();
const emit = defineEmits<{ decide: [projectId: string] }>();

const inbox = useInbox();
const projects = useProjects();
const pending = usePendingStaff();

const staff = computed(() => pending.data.value ?? []);
const decisions = computed(() => projects.data.value?.filter(p => AWAITS_USER.includes(p.status)) ?? []);
const jobOf = (id: string | undefined) => projects.data.value?.find(p => p.id === id && p.kind === 'job');
const projectName = (id: string | undefined) => projects.data.value?.find(p => p.id === id)?.name ?? id;
const isPaused = (id: string | undefined) => projects.data.value?.find(p => p.id === id)?.status === 'paused';

/** Less what is among the decisions already. */
const messages = computed(() =>
  withoutDecisions(inbox.data.value ?? [], decisions.value, staff.value).filter(i => props.only === undefined || i.id === props.only)
);
/** These have answers of their own. */
const checkpoints = computed(() =>
  messages.value.flatMap(item => {
    const id = checkpointIn(item);
    return id === undefined ? [] : [{ item, id }];
  })
);
const written = computed(() => messages.value.filter(item => checkpointIn(item) === undefined));
const empty = computed(
  () => inbox.data.value !== undefined && [messages, decisions, staff].every(list => list.value.length === 0)
);
</script>

<template>
  <ErrorNote :error="inbox.error.value" />

  <p v-if="only === undefined && empty" class="empty">Nothing waits for you. The office is on it.</p>

  <section v-if="only === undefined && (decisions.length || staff.length)" class="stack-3">
    <h2>Decisions</h2>
    <DecisionCard
      v-for="project in decisions"
      :key="project.id"
      :project="project"
      :inside="inside"
      @decide="emit('decide', project.id)"
    />
    <StaffRequestCard v-for="request in staff" :key="request.id" :request="request" show-project />
  </section>

  <section v-if="checkpoints.length" class="stack-3">
    <h2 v-if="only === undefined">Checkpoints</h2>
    <CheckpointCard v-for="{ item, id } in checkpoints" :id="id" :key="item.id" :project-id="item.projectId!" :project="projectName(item.projectId)" :paused="isPaused(item.projectId)" />
  </section>

  <section v-if="written.length" class="stack-3">
    <template v-if="only === undefined">
      <h2>Messages</h2>
      <p v-if="inbox.data.value?.length === LIST_CAP" class="muted">
        Showing the oldest {{ LIST_CAP }}: answer or dismiss some to see the rest.
      </p>
    </template>
    <InboxMessage v-for="item in written" :key="item.id" :item="item" :project="projectName(item.projectId)" :job="jobOf(item.projectId)" />
  </section>
</template>

<style scoped>
/* As wide as the page, also with a message that has a long line of code. */
section { grid-template-columns: minmax(0, 1fr); }
</style>

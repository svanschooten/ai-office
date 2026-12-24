<script setup lang="ts">
/** One message in full, and what can be done with it: as in the tray while it waits for the user. */
import { ArrowRight } from '@lucide/vue';
import { computed } from 'vue';
import { useInbox, useMessage } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import InboxList from '@/components/InboxList.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import RelTime from '@/components/RelTime.vue';
import { isJob, mailState, titleOf, useNames } from '../mail';
import { floorById, projectFloorId, type Building } from '../model';

const props = defineProps<{ id: string; building: Building }>();
const emit = defineEmits<{ go: [floor: string] }>();

const inbox = useInbox();
const waits = computed(() => inbox.data.value?.some(i => i.id === props.id) === true);
// Not all that waits is a message: a worker's state may ask something too
const query = useMessage(() => props.id, () => inbox.data.value !== undefined && !waits.value);
const message = computed(() => query.data.value);
const { who, projectName } = useNames();
const floor = computed(() => {
  const project = message.value?.projectId;
  return project === undefined ? undefined : floorById(props.building, projectFloorId(project));
});
</script>

<template>
  <InboxList v-if="waits" inside :only="id" />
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
      <button type="button" class="button small" @click="emit('go', floor.id)">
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

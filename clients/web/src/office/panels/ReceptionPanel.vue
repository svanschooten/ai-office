<script setup lang="ts">
/** The reception: has a small job done, and holds the note on what happened while the user was away. */
import { NotebookPen, User } from '@lucide/vue';
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { may } from '@/api/client';
import NewJobForm from '@/components/NewJobForm.vue';
import type { Away } from '../away';
import { projectFloorId, type Waiting } from '../model';
import type { Target } from '../things';
import AwayPanel from './AwayPanel.vue';

const props = defineProps<{ away: Away | undefined; waiting: readonly Waiting[] }>();
const emit = defineEmits<{ goto: [target: Target] }>();

/** The note first when there is one, as it was when the panel opened. */
const first = may('approve') && (props.away?.happened.length ?? 0) === 0 ? 'job' : 'note';
</script>

<template>
  <TabsRoot :default-value="first">
    <TabsList class="tabs-list" aria-label="At the reception">
      <TabsTrigger value="note" class="tab"><NotebookPen aria-hidden="true" />While you were away</TabsTrigger>
      <TabsTrigger value="job" class="tab"><User aria-hidden="true" />A small job</TabsTrigger>
    </TabsList>
    <TabsContent value="note" class="tab-panel stack-3"><AwayPanel :away="away" :waiting="waiting" @goto="emit('goto', $event)" /></TabsContent>
    <TabsContent value="job" class="tab-panel stack-3">
      <template v-if="may('approve')">
        <p class="muted intro">One worker does it at once, without a team or a plan to approve. You find the result on the delivery table.</p>
        <NewJobForm @created="emit('goto', { floor: projectFloorId($event) })" />
      </template>
      <p v-else class="empty">Starting a small job takes a token with the <code>approve</code> scope.</p>
    </TabsContent>
  </TabsRoot>
</template>

<style scoped>
.intro { margin: 0; }
</style>

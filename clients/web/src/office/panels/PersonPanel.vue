<script lang="ts">
import { ref } from 'vue';

type Tab = 'about' | 'chat' | 'history';
/** Stays with the user from one worker to the next. */
const lastTab = ref<Tab>('about');
</script>

<script setup lang="ts">
/** Someone on a floor: their card and what they have to do, writing with them, and what they did. */
import { History, IdCard, MessageSquare } from '@lucide/vue';
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { computed, watch } from 'vue';
import { useInbox, useSnapshot, useStatus, useTasks } from '@/api/queries';
import CeoCard from '@/components/CeoCard.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import WorkerCard from '@/components/WorkerCard.vue';
import { TASK_COLUMNS } from '@/lib/states';
import type { Project, Task } from '@ai-office/contract';
import type { Opened } from '../things';
import ChatPanel from './ChatPanel.vue';
import HistoryPanel from './HistoryPanel.vue';

const props = defineProps<{ opened: Extract<Opened, { kind: 'person' }>; project: Project | undefined }>();
const id = computed(() => props.opened.id);

const snapshot = useSnapshot();
const status = useStatus();
const inbox = useInbox();
const worker = computed(() => snapshot.data.value?.workers.find(w => w.id === id.value));

const tasks = useTasks(
  () => props.project?.id ?? '',
  () => props.project !== undefined
);
/** What it is at first, then what comes next; finished work is in the boxes. */
const ORDER: readonly Task['status'][] = ['in_progress', 'blocked', 'review', 'ready', 'todo'];
const open = computed(() =>
  ORDER.flatMap(s => (tasks.data.value ?? []).filter(t => t.owner === id.value && t.status === s))
);
const column = (task: Task) => TASK_COLUMNS.find(c => c.status === task.status);

/** What it wrote and still waits in the inbox. */
const unread = computed(() => inbox.data.value?.filter(i => i.senderId === `worker:${id.value}`).length ?? 0);
// Someone who waits for the user is there to be answered
const tab = ref<Tab>(props.opened.chat || unread.value > 0 ? 'chat' : lastTab.value);
const choose = (value: string | number) => (tab.value = lastTab.value = value as Tab);
// Asked for again while this is open
watch(() => props.opened, ({ chat }) => {
  if (chat) tab.value = 'chat';
});
</script>

<template>
  <CeoCard v-if="id === 'ceo' && status.data.value" :ceo="status.data.value.ceo" :teams="status.data.value.managedTeamsCount" />
  <TabsRoot v-else-if="worker" :model-value="tab" @update:model-value="choose">
    <TabsList class="tabs-list" :aria-label="worker.name">
      <TabsTrigger value="about" class="tab"><IdCard aria-hidden="true" />About</TabsTrigger>
      <TabsTrigger value="chat" class="tab">
        <MessageSquare aria-hidden="true" />Chat
        <span v-if="unread" class="badge tone-highlight">{{ unread }}<span class="sr-only"> in your inbox</span></span>
      </TabsTrigger>
      <TabsTrigger value="history" class="tab"><History aria-hidden="true" />History</TabsTrigger>
    </TabsList>
    <TabsContent value="about" class="tab-panel stack-3">
      <WorkerCard :worker="worker" :project-name="project?.name" unnamed />
      <section v-if="project" class="stack">
        <h3 class="label">Its tasks</h3>
        <ErrorNote :error="tasks.error.value" />
        <p v-if="tasks.data.value && open.length === 0" class="muted">No open tasks.</p>
        <div v-for="task in open" :key="task.id" class="task">
          <span>{{ task.title }}</span>
          <span class="badge" :class="`tone-${column(task)?.tone}`">{{ column(task)?.label }}</span>
        </div>
      </section>
    </TabsContent>
    <TabsContent value="chat" class="tab-panel"><ChatPanel :worker="worker" /></TabsContent>
    <TabsContent value="history" class="tab-panel"><HistoryPanel :worker-id="id" /></TabsContent>
  </TabsRoot>
</template>

<style scoped>
.task {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; padding: 6px 10px;
  border: 1px solid var(--border); border-radius: var(--radius); font-size: 13px; overflow-wrap: anywhere;
}
.tab .badge { padding: 0 5px; }
</style>

<script setup lang="ts">
/**
 * What a click on a floor opens, over the drawing: someone on it, or one of
 * its things. It leaves the rest of the page usable, so it isn't modal.
 */
import { X } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import ProjectMessages from '@/components/project/ProjectMessages.vue';
import StateBadge from '@/components/StateBadge.vue';
import { resultsOf } from '@/lib/result';
import { workerLook } from '@/lib/states';
import type { Project } from '@svanschooten/ai-office-contract';
import AuditLog from '@/components/AuditLog.vue';
import InboxList from '@/components/InboxList.vue';
import NewProjectForm from '@/components/NewProjectForm.vue';
import BenchmarkResults from '@/components/benchmarks/BenchmarkResults.vue';
import MemoryBook from '@/components/memory/MemoryBook.vue';
import RoutineBook from '@/components/routines/RoutineBook.vue';
import LessonBook from '@/components/lessons/LessonBook.vue';
import BackendsPanel from '@/components/settings/BackendsPanel.vue';
import ToolsPanel from '@/components/settings/ToolsPanel.vue';
import FirstRun from '@/components/start/FirstRun.vue';
import UsageLedger from '@/components/UsageLedger.vue';
import { may } from '@/api/client';
import type { Away } from '../away';
import { projectFloorId, type Building, type Person } from '../model';
import { thing, type Opened, type Target } from '../things';
import BenchesPanel from './BenchesPanel.vue';
import BoardPanel from './BoardPanel.vue';
import ControlPanel from './ControlPanel.vue';
import CratesPanel from './CratesPanel.vue';
import DirectoryPanel from './DirectoryPanel.vue';
import DrawersPanel from './DrawersPanel.vue';
import DeliveryPanel from './DeliveryPanel.vue';
import DonePanel from './DonePanel.vue';
import MailPanel from './MailPanel.vue';
import MetersPanel from './MetersPanel.vue';
import MessagePanel from './MessagePanel.vue';
import NotesPanel from './NotesPanel.vue';
import PersonPanel from './PersonPanel.vue';
import PinboardPanel from './PinboardPanel.vue';
import PlaquesPanel from './PlaquesPanel.vue';
import PlaybooksPanel from './PlaybooksPanel.vue';
import ReceptionPanel from './ReceptionPanel.vue';
import SignPanel from './SignPanel.vue';

const props = defineProps<{
  opened: Opened;
  building: Building;
  /** What happened while the user was away. */
  away: Away | undefined;
  /** Who is open, if someone is. */
  person: Person | undefined;
  /** Those in the archive. */
  archived: readonly Project[];
  /** The floor's project, or the one they work on. */
  project: Project | undefined;
  /** On the left, for someone who is on the right. */
  left: boolean;
}>();
const emit = defineEmits<{ close: []; goto: [target: Target] }>();

const title = computed(() => {
  if (props.opened.kind === 'message') return 'Message';
  if (props.opened.kind === 'thing') return thing(props.opened.id).name;
  return props.person?.role === 'ceo' ? 'CEO' : (props.person?.name ?? 'Someone');
});

const results = computed(() => resultsOf(props.building.floors.flatMap(f => f.project ?? [])));
const completed = computed(() =>
  props.building.floors
    .flatMap(f => (f.project?.status === 'completed' ? [f.project] : []))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
);

/** Whether the office has no project at all, also none in the archive, as the panel opened. */
const first = props.archived.length === 0 && !props.building.floors.some(f => f.project !== undefined);

/** Whose lessons are shown beside the office's. */
const lessonsOf = ref('');

// The keyboard follows into the panel, to the part that PgUp and PgDn scroll,
// and back to where it was
const root = ref<HTMLElement | null>(null);
const content = ref<HTMLElement | null>(null);
const from = document.activeElement;
onMounted(() => content.value?.focus({ preventScroll: true }));
onBeforeUnmount(() => {
  if (root.value?.contains(document.activeElement) && from instanceof HTMLElement && from.isConnected) {
    from.focus({ preventScroll: true });
  }
});
</script>

<template>
  <section ref="root" class="opened" :class="{ aside: opened.kind === 'person', slim: opened.kind === 'message' || (opened.kind === 'thing' && thing(opened.id).narrow), left }" role="dialog" :aria-label="title">
    <header>
      <h2>{{ title }}</h2>
      <span v-if="opened.kind === 'thing'" class="muted about">{{ thing(opened.id).about }}</span>
      <StateBadge v-if="person && person.role !== 'ceo'" :look="workerLook(person.status)" :state="person.status" />
      <button type="button" class="button small ghost close" aria-label="Close" @click="emit('close')">
        <X aria-hidden="true" />
      </button>
    </header>
    <div ref="content" class="content" tabindex="-1">
      <PersonPanel v-if="opened.kind === 'person'" :key="opened.id" :opened="opened" :project="project" />
      <MessagePanel v-else-if="opened.kind === 'message'" :id="opened.id" :building="building" @go="emit('goto', $event)" />
      <template v-else-if="project">
        <ProjectMessages v-if="opened.id === 'postbox'" :project-id="project.id" :job="project.kind === 'job' ? project : undefined" />
        <DonePanel v-else-if="opened.id === 'boxes'" :project="project" />
        <SignPanel v-else-if="opened.id === 'sign'" :key="project.id" :building="building" :project="project" />
        <BoardPanel
          v-else
          :key="opened.id"
          :project-id="project.id"
          :job="project.kind === 'job'"
          :first="opened.id === 'plan' ? 'plan' : 'tasks'"
        />
      </template>
      <ReceptionPanel v-else-if="opened.id === 'note'" :away="away" :waiting="building.waiting" @goto="emit('goto', $event)" />
      <DirectoryPanel v-else-if="opened.id === 'directory'" :building="building" @go="emit('goto', { floor: $event })" />
      <MailPanel v-else-if="opened.id === 'mail'" @open="emit('goto', { floor: 'lobby', message: $event })" />
      <MetersPanel v-else-if="opened.id === 'meters'" :building="building" :first="opened.which" @go="emit('goto', { floor: $event })" />
      <UsageLedger v-else-if="opened.id === 'ledger'" />
      <DrawersPanel v-else-if="opened.id === 'drawers'" :building="building" :first="opened.which" @goto="emit('goto', $event)" />
      <PinboardPanel v-else-if="opened.id === 'pinboard'" />
      <BackendsPanel v-else-if="opened.id === 'racks'" :marked="opened.which" />
      <ControlPanel v-else-if="opened.id === 'control'" />
      <ToolsPanel v-else-if="opened.id === 'tools'" />
      <PlaybooksPanel v-else-if="opened.id === 'playbooks'" :first="opened.which" />
      <NotesPanel v-else-if="opened.id === 'notes'" :building="building" :first="opened.which" />
      <LessonBook v-else-if="opened.id === 'lessons'" v-model:project="lessonsOf" />
      <BenchesPanel v-else-if="opened.id === 'benches'" :building="building" :first="opened.which" @go="emit('goto', { floor: $event })" />
      <BenchmarkResults v-else-if="opened.id === 'scoreboard'" />
      <CratesPanel v-else-if="opened.id === 'crates'" :projects="archived" :first="opened.which" />
      <template v-else-if="opened.id === 'cabinets'">
        <AuditLog v-if="may('admin')" />
        <p v-else class="empty">The audit log takes a token with the <code>admin</code> scope.</p>
      </template>
      <MemoryBook v-else-if="opened.id === 'memory'" />
      <RoutineBook v-else-if="opened.id === 'calendar'" />
      <DeliveryPanel v-else-if="opened.id === 'delivery'" :projects="results" @goto="emit('goto', $event)" />
      <PlaquesPanel v-else-if="opened.id === 'plaques'" :projects="completed" @go="emit('goto', { floor: $event })" />
      <InboxList v-else-if="opened.id === 'tray'" inside @decide="emit('goto', { floor: projectFloorId($event), thing: 'plan' })" />
      <FirstRun v-else-if="may('approve') && first" @created="emit('goto', { floor: projectFloorId($event) })" />
      <template v-else-if="may('approve')">
        <p class="muted intro">
          Tell the CEO what you want done. It analyzes the project, may ask you questions, and proposes a team for you to approve.
        </p>
        <NewProjectForm @created="emit('goto', { floor: projectFloorId($event) })" />
      </template>
      <p v-else class="empty">Starting a project takes a token with the <code>approve</code> scope.</p>
    </div>
  </section>
</template>

<style scoped>
.opened {
  position: absolute; z-index: 3; inset: var(--space-3) var(--space-3) auto; max-height: calc(100% - 2 * var(--space-3)); display: flex; flex-direction: column; min-height: 0;
  background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--radius);
  box-shadow: 0 8px 30px rgb(0 0 0 / 0.35);
}
/* Beside the people it is about, as far as it can be */
.opened.aside { left: auto; width: 350px; }
.opened.slim { left: auto; width: 440px; max-width: calc(100% - 2 * var(--space-3)); }
.opened.aside.left { left: var(--space-3); right: auto; }
header { display: flex; align-items: center; gap: var(--space-2); padding: 8px 8px 8px 14px; border-bottom: 1px solid var(--border); }
h2 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.about { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.close { margin-left: auto; padding-inline: 6px; }
.content { min-height: 0; overflow: auto; display: grid; gap: var(--space-3); align-content: start; padding: var(--space-3); outline: none; }
.content > * { min-width: 0; }
.intro { margin: 0; }
</style>

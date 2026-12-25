<script setup lang="ts">
/** Beside the building: who is on the floor shown, or in the whole office, and what waits for the user. */
import { ArrowRight, NotebookPen } from '@lucide/vue';
import { computed } from 'vue';
import StateBadge from '@/components/StateBadge.vue';
import CancelProject from '@/components/project/CancelProject.vue';
import { projectLook, workerLook } from '@/lib/states';
import FloorPeople from './FloorPeople.vue';
import FloorThings from './FloorThings.vue';
import FloorWaiting from './FloorWaiting.vue';
import { byState, type Building, type Floor, type Person, type RoomKind } from './model';
import type { Opened, Target } from './things';

const props = defineProps<{
  building: Building;
  /** None for the whole building. */
  floor: Floor | undefined;
  /** The person or thing that is open. */
  opened: Opened | undefined;
  /** There is a note at the reception about what happened while the user was away. */
  note: boolean;
  /** Messages that could not be delivered and were not looked at. */
  undeliverable: number;
  /** Drafted lessons that wait for the user. */
  proposals: number;
}>();
const emit = defineEmits<{ open: [what: Opened | undefined]; goto: [target: Target]; point: [id: string | undefined] }>();

const ABOUT: Partial<Record<RoomKind, string>> = {
  penthouse: 'The CEO works here. What waits for you lands in your tray.',
  roof: 'Out in the air: some workers take their break here, and leave when there is work.',
  lounge: 'Workers come here when they have had nothing to do for a minute, and leave when there is work.',
  hr: 'A drawer per position holds its template; it is ajar while someone holds the position. Teams ask for more staff on the pinboard.',
  archive: 'A box per archived project, and the cabinets with everything the office recorded.',
  engine: 'A rack per backend: its lights are on while it works, and red when it is not used. A card on the workbench means that a tool needs setting up.',
  library: 'The playbooks, a binder per project with what its workers wrote down, and the lessons: a paper in the tray there is a draft that waits for you.',
  lab: 'A bench per project: work that is handed in is checked here, if the project has checks. The board compares models.',
  accounting: 'A meter per project shows how much of its budget is used.',
  lobby: 'Whoever is hired comes in here, and whoever leaves goes out.',
};
const NOBODY: Partial<Record<RoomKind, string>> = {
  project: 'Nobody is here now.',
  roof: 'Nobody takes the air now.',
  lobby: 'Nobody stays here: people only come and go.',
  hr: 'Nobody works here: you hire, on what the CEO and the teams propose.',
  archive: 'Nobody works here: what comes in stays as it is.',
  engine: 'Nobody works here: the machines do.',
  library: 'Nobody works here: workers get what they need to read with their work.',
  lab: 'Nobody works here: the checks run by themselves.',
  accounting: 'Nobody works here: the office keeps its own books.',
  penthouse: "Your token doesn't show the CEO.",
};

/** Again closes it. */
const toggle = (what: Opened) =>
  emit('open', props.opened?.kind === what.kind && props.opened.id === what.id ? undefined : what);

const people = computed(() => props.floor?.people ?? props.building.people);
const waiting = computed(() => props.floor?.waiting ?? props.building.waiting);

const counts = computed(() => byState(people.value));
const onRoof = computed(() => new Set(props.building.floors.find(f => f.kind === 'roof')?.people.map(p => p.id)));
/** Who is on the floor, and who of it is on a break elsewhere. */
const groups = computed(() => [
  { title: 'On this floor', who: withProject(people.value), none: NOBODY[props.floor?.kind ?? 'lobby'] ?? 'Nobody is here.' },
  ...[
    { title: 'In the lounge', who: props.floor?.away.filter(p => !onRoof.value.has(p.id)) ?? [], none: '' },
    { title: 'On the roof', who: props.floor?.away.filter(p => onRoof.value.has(p.id)) ?? [], none: '' },
  ].filter(g => g.who.length > 0),
]);
/** On a break here, where they come from. */
const onBreak = computed(() => props.floor?.kind === 'lounge' || props.floor?.kind === 'roof');
const withProject = (who: readonly Person[]) =>
  !onBreak.value
    ? who
    : who.map(p => ({ ...p, from: props.building.floors.find(f => f.project?.id === p.projectId && f.project)?.name }));
</script>

<template>
  <aside class="side" aria-label="On this floor">
    <header>
      <h2>{{ floor?.name ?? 'The office' }}</h2>
      <StateBadge v-if="floor?.project" :look="projectLook(floor.project.status)" />
    </header>
    <p v-if="floor && ABOUT[floor.kind]" class="muted">{{ ABOUT[floor.kind] }}</p>
    <div v-if="floor?.project" class="row">
      <RouterLink :to="`/projects/${floor.project.id}`" class="button small">
        Project page<ArrowRight aria-hidden="true" />
      </RouterLink>
      <CancelProject :key="floor.project.id" :project="floor.project" small />
    </div>

    <div v-if="!floor && counts.length" class="row">
      <span v-for="{ status, count } in counts" :key="status" class="badge" :class="`tone-${workerLook(status).tone}`">
        <component :is="workerLook(status).icon" aria-hidden="true" />{{ count }} {{ workerLook(status).label }}
      </span>
    </div>

    <button v-if="note && (!floor || floor.kind === 'lobby')" type="button" class="item target away" @click="emit('goto', { floor: 'lobby', thing: 'note' })">
      <span><b>While you were away</b><br />A note is at the reception.</span><NotebookPen aria-hidden="true" />
    </button>

    <FloorWaiting
      :waiting="waiting"
      :floor="floor"
      @goto="emit('goto', $event)"
      @chat="emit('open', { kind: 'person', id: $event, chat: true })"
    />
    <template v-if="floor">
      <FloorThings
        :on="floor.kind"
        :opened="opened?.kind === 'thing' ? opened.id : undefined"
        :counts="{ mail: undeliverable, lessons: proposals, tray: waiting.length, pinboard: waiting.length }"
        @toggle="toggle({ kind: 'thing', id: $event })"
      />
      <FloorPeople
        v-for="{ title, who, none } in groups"
        :key="title"
        :title="title"
        :people="who"
        :none="none"
        :opened="opened?.kind === 'person' ? opened.id : undefined"
        @toggle="toggle({ kind: 'person', id: $event })"
        @point="emit('point', $event)"
      />
    </template>
  </aside>
</template>

<!-- Not scoped: its sections and their items are in the components above -->
<style>
.side {
  display: flex; flex-direction: column; gap: var(--space-3); min-height: 0; overflow-y: auto;
  padding: var(--space-3); background: var(--surface); border-left: 1px solid var(--border);
}
.side > header { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.side > header h2 { flex: 1; overflow-wrap: anywhere; }
.side > section { display: grid; gap: 6px; }
/* Below the drawing (OfficeView.vue): wide and low */
@media (max-width: 1279px) {
  .side { border-left: 0; border-top: 1px solid var(--border); }
  .side > header h2 { flex: none; }
  .side > section { grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); align-items: start; }
  .side > section > h3, .side > section > p { grid-column: 1 / -1; }
}
.side .item {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 8px; padding: 7px 10px;
  border: 1px solid var(--border); border-radius: var(--radius); background: none; color: var(--text);
  font: 400 13px/18px var(--font-ui); text-align: left; text-decoration: none; overflow-wrap: anywhere; cursor: pointer;
}
.side .item:hover { border-color: var(--border-strong); }
.side .item > svg { width: 14px; height: 14px; color: var(--text-muted); }
.side .item.away { border-color: var(--highlight-fg); }
</style>

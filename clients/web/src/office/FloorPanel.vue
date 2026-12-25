<script setup lang="ts">
/** Beside the building: who is on the floor shown, or in the whole office, and what waits for the user. */
import { ArrowRight, MessageSquare, NotebookPen } from '@lucide/vue';
import { may } from '@/api/client';
import { computed } from 'vue';
import RoleBadge from '@/components/RoleBadge.vue';
import StateBadge from '@/components/StateBadge.vue';
import CancelProject from '@/components/project/CancelProject.vue';
import { projectLook, waitLabel, workerLook } from '@/lib/states';
import { byState, projectFloorId, type Building, type Floor, type Person, type RoomKind, type Waiting } from './model';
import { THINGS, thing, type Opened, type Target, type ThingId } from './things';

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

const isOpen = (kind: Opened['kind'], id: string) => props.opened?.kind === kind && props.opened.id === id;
/** Again closes it. */
const toggle = (what: Opened) => emit('open', isOpen(what.kind, what.id) ? undefined : what);
const things = computed(() =>
  (Object.keys(THINGS) as ThingId[])
    .map(id => ({ id, ...thing(id), count: id === 'mail' ? props.undeliverable : id === 'lessons' ? props.proposals : id === 'tray' || id === 'pinboard' ? waiting.value.length : 0 }))
    .filter(t => t.on === props.floor?.kind && (t.needs === undefined || may(t.needs)))
);

const people = computed(() => props.floor?.people ?? props.building.people);
const waiting = computed(() => props.floor?.waiting ?? props.building.waiting);

const counts = computed(() => byState(people.value));

/** Where it is decided: a team or plan at its project's meeting table, a message where the user is, the rest in the tray. */
const targetOf = (w: Waiting): Target =>
  (w.kind === 'team' || w.kind === 'plan') && w.projectId !== undefined
    ? { floor: projectFloorId(w.projectId), thing: 'plan' }
    : w.kind === 'message'
      ? { floor: props.floor?.id ?? 'penthouse', message: w.id }
      : props.floor?.kind === 'hr'
        ? { floor: 'hr', thing: 'pinboard' }
        : { floor: 'penthouse', thing: 'tray' };
/** A worker of this floor who wrote it: they are answered here. */
const writerOf = (w: Waiting) =>
  [...(props.floor?.people ?? []), ...(props.floor?.away ?? [])].find(p => p.id === w.from && p.role !== 'ceo')?.id;
const onRoof = computed(() => new Set(props.building.floors.find(f => f.kind === 'roof')?.people.map(p => p.id)));
/** Who is on the floor, and who of it is on a break elsewhere. */
const groups = computed(() => [
  { title: 'On this floor', who: people.value, none: NOBODY[props.floor?.kind ?? 'lobby'] ?? 'Nobody is here.' },
  ...[
    { title: 'In the lounge', who: props.floor?.away.filter(p => !onRoof.value.has(p.id)) ?? [], none: '' },
    { title: 'On the roof', who: props.floor?.away.filter(p => onRoof.value.has(p.id)) ?? [], none: '' },
  ].filter(g => g.who.length > 0),
]);
/** On a break, where they come from. */
const projectOf = (p: Person) =>
  props.floor?.kind === 'lounge' || props.floor?.kind === 'roof' ? props.building.floors.find(f => f.project?.id === p.projectId && f.project)?.name : undefined;
const nameOf = (p: Person) => (p.role === 'ceo' ? 'CEO' : p.name);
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

    <section v-if="waiting.length">
      <h3 class="label">{{ floor?.kind === 'penthouse' ? 'In your tray' : floor?.kind === 'hr' ? 'On the pinboard' : 'Waits for you' }}</h3>
      <template v-for="w in waiting" :key="`${w.kind} ${w.id}`">
        <button v-if="writerOf(w)" type="button" class="item writer" @click="emit('open', { kind: 'person', id: writerOf(w)!, chat: true })">
          <span>{{ w.text }}</span><MessageSquare aria-hidden="true" />
        </button>
        <button v-else type="button" class="item target" @click="emit('goto', targetOf(w))">
          <span>{{ w.text }}</span><ArrowRight aria-hidden="true" />
        </button>
      </template>
    </section>

    <section v-if="things.length">
      <h3 class="label">In the room</h3>
      <div class="things">
        <button
          v-for="{ id, name, about, icon, count } in things"
          :key="id"
          type="button"
          class="button small"
          :title="about"
          :aria-pressed="isOpen('thing', id)"
          @click="toggle({ kind: 'thing', id })"
        >
          <component :is="icon" aria-hidden="true" />{{ name }}
          <span v-if="count" class="badge" :class="id === 'mail' ? 'tone-danger' : 'tone-highlight'">{{ count }}<span class="sr-only">{{ id === 'mail' ? ' undeliverable' : ' for you' }}</span></span>
        </button>
      </div>
    </section>

    <section v-for="{ title, who, none } in floor ? groups : []" :key="title">
      <h3 class="label">{{ title }}</h3>
      <p v-if="who.length === 0" class="muted">{{ none }}</p>
      <button
        v-for="person in who"
        :key="person.id"
        type="button"
        class="item person"
        :aria-pressed="isOpen('person', person.id)"
        @click="toggle({ kind: 'person', id: person.id })"
        @pointerenter="emit('point', person.id)"
        @pointerleave="emit('point', undefined)"
      >
        <b>{{ nameOf(person) }}</b>
        <StateBadge :look="workerLook(person.status)" :state="person.status" />
        <span class="what">
          <RoleBadge :role="person.role" :position="person.position" />
          <span v-if="projectOf(person)" class="muted">{{ projectOf(person) }}</span>
          <span v-if="person.waitReason" class="muted">{{ waitLabel(person.waitReason) }}</span>
        </span>
      </button>
    </section>
  </aside>
</template>

<style scoped>
.side {
  display: flex; flex-direction: column; gap: var(--space-3); min-height: 0; overflow-y: auto;
  padding: var(--space-3); background: var(--surface); border-left: 1px solid var(--border);
}
header { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
h2 { flex: 1; overflow-wrap: anywhere; }
section { display: grid; gap: 6px; }
.things { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
/* Below the drawing (OfficeView.vue): wide and low */
@media (max-width: 1279px) {
  .side { border-left: 0; border-top: 1px solid var(--border); }
  h2 { flex: none; }
  section { grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); align-items: start; }
  section > h3, section > p, .things { grid-column: 1 / -1; }
  .things { grid-template-columns: repeat(4, 1fr); }
}
.things .button { justify-content: flex-start; }
.things .button[aria-pressed='true'] { border-color: var(--accent-fg); color: var(--accent-fg); }
.item {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 8px; padding: 7px 10px;
  border: 1px solid var(--border); border-radius: var(--radius); background: none; color: var(--text);
  font: 400 13px/18px var(--font-ui); text-align: left; text-decoration: none; overflow-wrap: anywhere;
}
.item:hover { border-color: var(--border-strong); }
.item > svg { width: 14px; height: 14px; color: var(--text-muted); }
.person, .writer, .target { cursor: pointer; }
.away { border-color: var(--highlight-fg); }
.things .badge { margin-left: auto; padding: 0 5px; }
.person[aria-pressed='true'] { border-color: var(--accent-fg); background: color-mix(in srgb, var(--accent-fill) 12%, transparent); }
.what { grid-column: 1 / -1; display: flex; gap: 8px; align-items: center; font-size: 12px; }
</style>

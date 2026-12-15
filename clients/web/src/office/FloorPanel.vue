<script setup lang="ts">
/** Beside the building: who is on the floor shown, or in the whole office, and what waits for the user. */
import { ArrowRight, MessageSquare } from '@lucide/vue';
import { computed } from 'vue';
import RoleBadge from '@/components/RoleBadge.vue';
import StateBadge from '@/components/StateBadge.vue';
import { projectLook, waitLabel, workerLook } from '@/lib/states';
import type { Building, Floor, Person, RoomKind, Waiting } from './model';
import { THINGS, type Opened, type ThingId } from './things';

const props = defineProps<{
  building: Building;
  /** None for the whole building. */
  floor: Floor | undefined;
  /** The person or thing that is open. */
  opened: Opened | undefined;
}>();
const emit = defineEmits<{ open: [what: Opened | undefined]; point: [id: string | undefined] }>();

const ABOUT: Partial<Record<RoomKind, string>> = {
  penthouse: 'The CEO works here. What waits for you lands in your tray.',
  lounge: 'Workers come here when they have had nothing to do for a minute, and leave when there is work.',
  lobby: 'Arrivals and the directory come here later.',
};
const NOBODY: Partial<Record<RoomKind, string>> = {
  project: 'Nobody is here now.',
  penthouse: "Your token doesn't show the CEO.",
};

const isOpen = (kind: Opened['kind'], id: string) => props.opened?.kind === kind && props.opened.id === id;
/** Again closes it. */
const toggle = (what: Opened) => emit('open', isOpen(what.kind, what.id) ? undefined : what);
const things = Object.entries(THINGS).map(([id, thing]) => ({ id: id as ThingId, ...thing }));

const people = computed(() => props.floor?.people ?? props.building.people);
const waiting = computed(() => props.floor?.waiting ?? props.building.waiting);

/** How many are in each state, those at work first. */
const ORDER = ['working', 'waiting', 'paused', 'idle', 'hired'];
const counts = computed(() => {
  const by = new Map<string, number>();
  for (const { status } of people.value) by.set(status, (by.get(status) ?? 0) + 1);
  const rank = (s: string) => (ORDER.includes(s) ? ORDER.indexOf(s) : ORDER.length);
  return [...by].sort(([a], [b]) => rank(a) - rank(b)).map(([status, count]) => ({ status, count }));
});

const pageOf = (w: Waiting) => ((w.kind === 'team' || w.kind === 'plan') && w.projectId ? `/projects/${w.projectId}` : '/inbox');
/** A worker of this floor who wrote it: they are answered here. */
const writerOf = (w: Waiting) =>
  [...(props.floor?.people ?? []), ...(props.floor?.away ?? [])].find(p => p.id === w.from && p.role !== 'ceo')?.id;
/** Who is on the floor, and who of it is in the lounge. */
const groups = computed(() => [
  { title: 'On this floor', who: people.value, none: NOBODY[props.floor?.kind ?? 'lobby'] ?? 'Nobody is here.' },
  ...(props.floor?.away.length ? [{ title: 'In the lounge', who: props.floor.away, none: '' }] : []),
]);
/** In the lounge, where they come from. */
const projectOf = (p: Person) =>
  props.floor?.kind === 'lounge' ? props.building.floors.find(f => f.project?.id === p.projectId && f.project)?.name : undefined;
const nameOf = (p: Person) => (p.role === 'ceo' ? 'CEO' : p.name);
</script>

<template>
  <aside class="side" aria-label="On this floor">
    <header>
      <h2>{{ floor?.name ?? 'The office' }}</h2>
      <StateBadge v-if="floor?.project" :look="projectLook(floor.project.status)" />
    </header>
    <p v-if="floor && ABOUT[floor.kind]" class="muted">{{ ABOUT[floor.kind] }}</p>
    <RouterLink v-if="floor?.project" :to="`/projects/${floor.project.id}`" class="button small open">
      Project page<ArrowRight aria-hidden="true" />
    </RouterLink>

    <div v-if="!floor && counts.length" class="row">
      <span v-for="{ status, count } in counts" :key="status" class="badge" :class="`tone-${workerLook(status).tone}`">
        <component :is="workerLook(status).icon" aria-hidden="true" />{{ count }} {{ workerLook(status).label }}
      </span>
    </div>

    <section v-if="waiting.length">
      <h3 class="label">{{ floor?.kind === 'penthouse' ? 'In your tray' : 'Waits for you' }}</h3>
      <template v-for="w in waiting" :key="`${w.kind} ${w.id}`">
        <button v-if="writerOf(w)" type="button" class="item writer" @click="emit('open', { kind: 'person', id: writerOf(w)!, chat: true })">
          <span>{{ w.text }}</span><MessageSquare aria-hidden="true" />
        </button>
        <RouterLink v-else :to="pageOf(w)" class="item">
          <span>{{ w.text }}</span><ArrowRight aria-hidden="true" />
        </RouterLink>
      </template>
    </section>

    <section v-if="floor?.project">
      <h3 class="label">In the room</h3>
      <div class="things">
        <button
          v-for="{ id, name, about, icon } in things"
          :key="id"
          type="button"
          class="button small"
          :title="about"
          :aria-pressed="isOpen('thing', id)"
          @click="toggle({ kind: 'thing', id })"
        >
          <component :is="icon" aria-hidden="true" />{{ name }}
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
.open { justify-self: start; align-self: flex-start; }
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
.person, .writer { cursor: pointer; }
.person[aria-pressed='true'] { border-color: var(--accent-fg); background: color-mix(in srgb, var(--accent-fill) 12%, transparent); }
.what { grid-column: 1 / -1; display: flex; gap: 8px; align-items: center; font-size: 12px; }
</style>

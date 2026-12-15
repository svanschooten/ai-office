<script setup lang="ts">
/** Beside the building: who is on the floor shown, or in the whole office, and what waits for the user. */
import { ArrowRight } from '@lucide/vue';
import { computed } from 'vue';
import RoleBadge from '@/components/RoleBadge.vue';
import StateBadge from '@/components/StateBadge.vue';
import { projectLook, workerLook } from '@/lib/states';
import type { Building, Floor, Person, RoomKind, Waiting } from './model';

const props = defineProps<{
  building: Building;
  /** None for the whole building. */
  floor: Floor | undefined;
  /** The person marked on the floor. */
  marked: string | undefined;
}>();
const emit = defineEmits<{ mark: [id: string | undefined] }>();

const ABOUT: Partial<Record<RoomKind, string>> = {
  penthouse: 'The CEO works here. What waits for you lands in your tray.',
  lounge: 'Workers without a project.',
  lobby: 'Arrivals and the directory come here later.',
};
const NOBODY: Partial<Record<RoomKind, string>> = {
  project: 'Nobody works on this project now.',
  penthouse: "Your token doesn't show the CEO.",
};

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

/** Why someone waits or is paused, after their state. */
const WHY: Record<string, string> = {
  reply: 'for a reply',
  capacity: 'for a free turn slot',
  backend: 'until its backend answers',
  user: 'by you',
};

const pageOf = (w: Waiting) => ((w.kind === 'team' || w.kind === 'plan') && w.projectId ? `/projects/${w.projectId}` : '/inbox');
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
      <RouterLink v-for="w in waiting" :key="`${w.kind} ${w.id}`" :to="pageOf(w)" class="item">
        <span>{{ w.text }}</span><ArrowRight aria-hidden="true" />
      </RouterLink>
    </section>

    <section v-if="floor">
      <h3 class="label">On this floor</h3>
      <p v-if="people.length === 0" class="muted">{{ NOBODY[floor.kind] ?? 'Nobody is here.' }}</p>
      <button
        v-for="person in people"
        :key="person.id"
        type="button"
        class="item person"
        :aria-pressed="person.id === marked"
        @click="emit('mark', person.id === marked ? undefined : person.id)"
      >
        <b>{{ nameOf(person) }}</b>
        <StateBadge :look="workerLook(person.status)" :state="person.status" />
        <span class="what">
          <RoleBadge :role="person.role" :position="person.position" />
          <span v-if="person.waitReason" class="muted">{{ WHY[person.waitReason] ?? person.waitReason }}</span>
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
/* Below the drawing (OfficeView.vue): wide and low */
@media (max-width: 1279px) {
  .side { border-left: 0; border-top: 1px solid var(--border); }
  h2 { flex: none; }
  section { grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); align-items: start; }
  section > h3, section > p { grid-column: 1 / -1; }
}
.item {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 8px; padding: 7px 10px;
  border: 1px solid var(--border); border-radius: var(--radius); background: none; color: var(--text);
  font: 400 13px/18px var(--font-ui); text-align: left; text-decoration: none; overflow-wrap: anywhere;
}
.item:hover { border-color: var(--border-strong); }
.item > svg { width: 14px; height: 14px; color: var(--text-muted); }
.person { cursor: pointer; }
.person[aria-pressed='true'] { border-color: var(--accent-fg); background: color-mix(in srgb, var(--accent-fill) 12%, transparent); }
.what { grid-column: 1 / -1; display: flex; gap: 8px; align-items: center; font-size: 12px; }
</style>

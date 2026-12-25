<script setup lang="ts">
/** The filing drawers: each position, who holds it, and its template. */
import { ArrowRight } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { usePositions } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import PositionEditor from '@/components/settings/PositionEditor.vue';
import StateBadge from '@/components/StateBadge.vue';
import { workerLook } from '@/lib/states';
import type { Building, Person } from '../model';
import { filed, holdersOf } from '../signs';
import type { Target } from '../things';

const props = defineProps<{ building: Building; /** The position whose drawer was clicked. */ first?: string | undefined }>();
const emit = defineEmits<{ goto: [target: Target] }>();

const positions = usePositions();
const drawers = computed(() =>
  filed(positions.data.value?.values() ?? []).map(position => ({ position, holders: holdersOf(position.id, props.building.people) }))
);

/** Empty for a new one. */
const chosen = ref(props.first);
watch(() => props.first, id => (chosen.value = id));
// Something to look at from the start
const shown = computed(() => chosen.value ?? drawers.value[0]?.position.id);
const open = computed(() => drawers.value.find(d => d.position.id === shown.value));

/** The floor someone is on now, which may be the lounge. */
const floorOf = (person: Person) => props.building.floors.find(f => f.people.some(p => p.id === person.id));
function goTo(person: Person) {
  const floor = floorOf(person);
  if (floor !== undefined) emit('goto', { floor: floor.id, person: person.id });
}
</script>

<template>
  <ErrorNote :error="positions.error.value" />
  <div class="drawers">
    <nav class="list" aria-label="Positions">
      <button
        v-for="{ position, holders } in drawers"
        :key="position.id"
        type="button"
        class="drawer"
        :aria-current="position.id === shown"
        @click="chosen = position.id"
      >
        <span class="grow">{{ position.name }}</span>
        <span v-if="position.warnings.length" class="badge tone-warn" :title="position.warnings.join('\n')">!</span>
        <span v-if="holders.length" class="badge tone-ok">{{ holders.length }}<span class="sr-only"> hired</span></span>
      </button>
      <button type="button" class="button small" :aria-pressed="shown === ''" @click="chosen = ''">New position</button>
    </nav>
    <div class="file stack-3">
      <section v-if="open" class="stack">
        <p v-if="open.position.description" class="about">{{ open.position.description }}</p>
        <h3 class="label">Who holds it</h3>
        <p v-if="open.holders.length === 0" class="muted about">Nobody now.</p>
        <button v-for="person in open.holders" :key="person.id" type="button" class="holder" @click="goTo(person)">
          <b>{{ person.role === 'ceo' ? 'CEO' : person.name }}</b>
          <StateBadge :look="workerLook(person.status)" :state="person.status" />
          <span class="muted where">{{ floorOf(person)?.name }}</span><ArrowRight aria-hidden="true" />
        </button>
      </section>
      <PositionEditor v-if="shown !== undefined" :id="shown === '' ? undefined : shown" :key="shown" @created="chosen = $event" />
    </div>
  </div>
</template>

<style scoped>
.drawers { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: var(--space-4); align-items: start; }
.list { display: grid; gap: 2px; position: sticky; top: 0; }
.drawer {
  display: flex; align-items: center; gap: 6px; text-align: left; padding: 4px 8px; cursor: pointer;
  border: 0; border-radius: var(--radius); background: none; color: var(--text); font: 500 13px/18px var(--font-ui);
}
.drawer:hover { background: color-mix(in srgb, var(--accent-fill) 8%, transparent); }
.drawer[aria-current='true'] { background: color-mix(in srgb, var(--accent-fill) 16%, transparent); color: var(--accent-fg); font-weight: 600; }
.list > .button { margin-top: 6px; justify-self: start; }
.about { margin: 0; }
.holder {
  display: flex; align-items: center; gap: 8px; padding: 6px 10px; cursor: pointer; text-align: left;
  background: none; color: var(--text); border: 1px solid var(--border); border-radius: var(--radius); font: 400 13px/18px var(--font-ui);
}
.holder:hover { border-color: var(--border-strong); }
.where { margin-left: auto; }
.holder svg { width: 14px; height: 14px; color: var(--text-muted); }
</style>

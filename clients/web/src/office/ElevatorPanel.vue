<script setup lang="ts">
/** The building's floors as elevator buttons: who is on each, and where something waits. */
import { ArrowUpRight, Building2, Lock, Maximize, Users } from '@lucide/vue';
import { computed, nextTick, ref, watch } from 'vue';
import { goesTo, type Building, type Floor, type Part } from './model';

const props = defineProps<{
  building: Building;
  /** The floor shown; none for the whole building. */
  here: string | undefined;
  /** The floor the pointer is over, in the building. */
  hovered: string | undefined;
}>();
const emit = defineEmits<{ go: [id: string | undefined]; hover: [id: string | undefined] }>();

const PARTS: readonly Part[] = ['top', 'projects', 'bottom', 'basement'];
const parts = computed(() =>
  PARTS.map(part => ({ part, floors: props.building.floors.filter(f => f.part === part) })).filter(
    p => p.floors.length > 0
  )
);

function says(floor: Floor): string {
  if (floor.access === 'locked') return 'Needs an admin token';
  if (floor.access === 'soon') return 'Not built yet';
  if (floor.access === 'page') return 'Opens its page';
  const people = `${floor.people.length} ${floor.people.length === 1 ? 'person' : 'people'}`;
  return floor.waiting.length === 0 ? people : `${people}, ${floor.waiting.length} waiting for you`;
}

const list = ref<HTMLElement | null>(null);
// Stepping through many projects keeps the floor's button in sight
watch(
  () => props.here,
  async () => {
    await nextTick();
    list.value?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }
);
</script>

<template>
  <nav class="elevator" aria-label="Elevator">
    <span class="label">Elevator</span>
    <div ref="list" class="floors">
      <ul v-for="{ part, floors } in parts" :key="part">
        <li v-for="floor in floors" :key="floor.id">
          <button
            type="button"
            class="floor"
            :class="[floor.access, { here: floor.id === here, hovered: floor.id === hovered }]"
            :disabled="!goesTo(floor)"
            :aria-current="floor.id === here ? 'location' : undefined"
            :title="says(floor)"
            @click="emit('go', floor.id)"
            @pointerenter="emit('hover', floor.id)"
            @pointerleave="emit('hover', undefined)"
          >
            <span class="no">{{ floor.no }}</span>
            <span class="name">{{ floor.name }}</span>
            <span class="facts" aria-hidden="true">
              <Lock v-if="floor.access === 'locked'" />
              <ArrowUpRight v-else-if="floor.access === 'page'" />
              <template v-else-if="floor.access === 'soon'">soon</template>
              <template v-else-if="floor.people.length"><Users />{{ floor.people.length }}</template>
              <span v-if="floor.access === 'open' && floor.waiting.length" class="mark tone-highlight" />
            </span>
            <span class="sr-only">{{ says(floor) }}</span>
          </button>
        </li>
      </ul>
    </div>
    <div class="foot">
      <button
        type="button"
        class="floor"
        :class="{ here: here === undefined }"
        :aria-current="here === undefined ? 'location' : undefined"
        :title="here === undefined ? 'You are here. Click to fit the building to the view again' : 'Out to the whole building'"
        @click="emit('go', undefined)"
      >
        <span class="no"><Building2 aria-hidden="true" /></span>
        <span class="name">Whole building</span>
        <span class="facts" aria-hidden="true"><Maximize v-if="here === undefined" /></span>
      </button>
      <span class="muted keys"><kbd>PgUp</kbd> <kbd>PgDn</kbd> change floor</span>
    </div>
  </nav>
</template>

<style scoped>
.elevator {
  display: flex; flex-direction: column; gap: var(--space-2); min-height: 0;
  padding: var(--space-3) var(--space-2); background: var(--surface); border-right: 1px solid var(--border);
}
.elevator > .label { padding: 0 8px; }
.floors { flex: 1; min-height: 0; overflow-y: auto; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
ul + ul { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--border); }
.floor {
  width: 100%; display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; align-items: center; gap: 8px;
  padding: 4px 8px; border: 1px solid transparent; border-radius: var(--radius); background: none; color: var(--text);
  font: 600 13px/20px var(--font-ui); text-align: left; cursor: pointer;
}
.floor:disabled { cursor: default; color: var(--text-muted); }
.floor.soon { opacity: 0.65; }
.floor.hovered, .floor:not(:disabled):hover { border-color: var(--border-strong); }
.no {
  font: 700 11px/20px var(--font-mono); text-align: center; color: var(--text-muted); background: var(--sunken);
  border: 1px solid var(--border-strong); border-radius: var(--radius-badge);
}
.no svg { width: 12px; height: 12px; vertical-align: -2px; }
[data-style='retro'] .no { border-radius: 50%; }
.name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.facts { display: inline-flex; align-items: center; gap: 5px; font: 400 11px/1 var(--font-mono); color: var(--text-muted); }
.facts svg { width: 12px; height: 12px; }
.mark { width: 8px; height: 8px; border-radius: 50%; background: var(--c-fill); border: 1px solid var(--c-fg); }
.floor.here { background: var(--accent-fill); color: var(--accent-on); border-color: var(--accent-fg); }
.floor.here .no { background: var(--accent-on); color: var(--accent-fill); border-color: var(--accent-on); }
.floor.here .facts { color: var(--accent-on); }
.foot { display: grid; gap: 8px; }
.keys { font-size: 12px; text-align: center; }
kbd {
  padding: 0 5px; font: 11px/16px var(--font-mono); color: var(--text-muted); background: var(--sunken);
  border: 1px solid var(--border-strong); border-radius: 3px;
}
</style>

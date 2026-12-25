<script setup lang="ts">
/**
 * What lies over the drawing: the names of the floors, people and things, and
 * what people say and do. For the mouse: the elevator has the same floors as
 * buttons, and the list beside the floor the same people.
 */
import { Users, X } from '@lucide/vue';
import { computed } from 'vue';
import { workerLook } from '@/lib/states';
import { toolIcon, type useBubbles } from './bubbles';
import type { LabelPlace } from './game';
import { floorById, goesTo, type Building, type Floor } from './model';

const props = defineProps<{
  building: Building;
  /** None for the whole building. */
  floor: Floor | undefined;
  /** Where the game says that each label goes. */
  places: readonly LabelPlace[];
  /** Who or what the pointer is over, there or in the list. */
  pointed: string | undefined;
  /** The person who is open. */
  opened: string | undefined;
  /** What hangs on the wall, by what it opens. */
  hung: ReadonlyArray<{ opens: string; name: string }>;
  /** Who walks through the lobby. */
  passing: ReadonlyMap<string, { name: string; what: string }>;
  bubbles: ReturnType<typeof useBubbles>;
}>();
/** The floor of the building the pointer is over. */
const hovered = defineModel<string | undefined>('hovered');
const emit = defineEmits<{ go: [floor: string]; read: [message: string] }>();

/** A label for each place that `of` has something to say about. */
const labelsFor = <T extends object>(of: (id: string) => T | undefined) =>
  props.places.flatMap(({ id, x, y }) => {
    const label = of(id);
    return label === undefined ? [] : [{ ...label, id, style: { left: `${x}px`, top: `${y}px` } }];
  });

const floors = computed(() =>
  props.floor !== undefined
    ? []
    : labelsFor(id => {
        const floor = floorById(props.building, id);
        return floor && { floor };
      })
);
/** Names over the one pointed at and the one who is open, and what people say and do. */
const people = computed(() =>
  labelsFor(id => {
    const person = props.floor?.people.find(p => p.id === id);
    const shown = id === props.pointed || id === props.opened;
    const bubble = props.bubbles.bubbles.value.get(id);
    return person === undefined || (!shown && bubble === undefined) ? undefined : { person, shown, bubble };
  })
);
const passers = computed(() => labelsFor(id => props.passing.get(id)));
/** The name of what hangs on the wall, over the one pointed at. */
const plates = computed(() => labelsFor(id => (id === props.pointed ? props.hung.find(h => h.opens === id) : undefined)));
</script>

<template>
  <div class="labels" aria-hidden="true">
    <div
      v-for="{ floor: f, style } in floors"
      :key="f.id"
      class="tag"
      :class="[f.access, { hovered: f.id === hovered }]"
      :style="style"
      @click="goesTo(f) && emit('go', f.id)"
      @pointerenter="hovered = f.id"
      @pointerleave="hovered = undefined"
    >
      <span class="no">{{ f.no }}</span>
      <b>{{ f.name }}</b>
      <span v-if="f.access === 'locked'" class="muted">admin</span>
      <template v-else>
        <span v-if="f.people.length" class="muted count-of"><Users />{{ f.people.length }}</span>
        <span v-if="f.waiting.length" class="badge tone-highlight">{{ f.waiting.length }} for you</span>
      </template>
    </div>
    <div v-for="{ person, shown, bubble, style } in people" :key="person.id" class="over" :style="style">
      <div
        v-if="bubble?.kind === 'say' && bubble.message"
        class="say reads"
        @click="emit('read', bubble.message)"
        @pointerenter="bubbles.hold(person.id)"
        @pointerleave="bubbles.release(person.id)"
      >{{ bubble.text }}</div>
      <div v-else-if="bubble?.kind === 'say'" class="say">{{ bubble.text }}</div>
      <div v-else-if="bubble" class="tool" :class="{ 'tone-danger': !bubble.ok }">
        <component :is="toolIcon(bubble.tool)" /><X v-if="!bubble.ok" />
      </div>
      <div v-if="shown" class="tag name">
        <b>{{ person.role === 'ceo' ? 'CEO' : person.name }}</b>
        <span class="muted">{{ workerLook(person.status).label }}</span>
      </div>
    </div>
    <div v-for="{ id, name, what, style } in passers" :key="id" class="over" :style="style">
      <div class="tag name"><b>{{ name }}</b><span class="muted">{{ what }}</span></div>
    </div>
    <div v-for="{ opens, name, style } in plates" :key="opens" class="over" :style="style">
      <div class="tag name"><b>{{ name }}</b></div>
    </div>
  </div>
</template>

<style scoped>
.labels { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.tag {
  position: absolute; transform: translateY(-50%); display: flex; align-items: center; gap: 6px; white-space: nowrap;
  padding: 1px 8px 1px 3px; font-size: 12px; line-height: 18px; pointer-events: auto;
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
}
.tag.open { cursor: pointer; }
.tag.hovered { border-color: var(--accent-fg); }
.tag b { max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
.tag .no {
  min-width: 24px; font: 700 11px/16px var(--font-mono); text-align: center; color: var(--text-muted);
  border: 1px solid var(--border-strong); border-radius: var(--radius-badge);
}
.tag .badge { padding: 0 5px; font-size: 9px; }
.count-of { display: inline-flex; align-items: center; gap: 3px; }
.count-of svg { width: 11px; height: 11px; }
.over { position: absolute; transform: translate(-50%, -100%); display: grid; justify-items: center; gap: 3px; pointer-events: none; }
.tag.name { position: static; transform: none; padding: 1px 8px; pointer-events: none; }
.say, .tool { background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--radius); }
.say {
  max-width: 200px; padding: 4px 8px; font-size: 12px; line-height: 16px; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;
}
.say.reads { pointer-events: auto; cursor: pointer; }
.say.reads:hover { border-color: var(--accent-fg); }
.tool { display: flex; gap: 2px; padding: 3px; }
.tool.tone-danger { color: var(--c-fg); border-color: var(--c-fg); }
.tool svg { width: 14px; height: 14px; }
</style>

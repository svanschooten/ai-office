<script setup lang="ts">
/** The things on the floor shown, as buttons beside it. */
import { computed } from 'vue';
import { may } from '@/api/client';
import type { Floor } from './model';
import { THINGS, thing, type ThingId } from './things';

const props = defineProps<{
  on: Floor['kind'];
  /** The one that is open. */
  opened: ThingId | undefined;
  /** How much waits at each. */
  counts: Partial<Record<ThingId, number>>;
}>();
const emit = defineEmits<{ toggle: [id: ThingId] }>();

const things = computed(() =>
  (Object.keys(THINGS) as ThingId[])
    .map(id => ({ id, ...thing(id), count: props.counts[id] ?? 0 }))
    .filter(t => t.on === props.on && (t.needs === undefined || may(t.needs)))
);
</script>

<template>
  <section v-if="things.length">
    <h3 class="label">In the room</h3>
    <div class="things">
      <button
        v-for="{ id, name, about, icon, count } in things"
        :key="id"
        type="button"
        class="button small"
        :title="about"
        :aria-pressed="opened === id"
        @click="emit('toggle', id)"
      >
        <component :is="icon" aria-hidden="true" />{{ name }}
        <span v-if="count" class="badge" :class="id === 'mail' ? 'tone-danger' : 'tone-highlight'">{{ count }}<span class="sr-only">{{ id === 'mail' ? ' undeliverable' : ' for you' }}</span></span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.things { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
@media (max-width: 1279px) {
  .things { grid-column: 1 / -1; grid-template-columns: repeat(4, 1fr); }
}
.button { justify-content: flex-start; }
.button[aria-pressed='true'] { border-color: var(--accent-fg); color: var(--accent-fg); }
.badge { margin-left: auto; padding: 0 5px; }
</style>

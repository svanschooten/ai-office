<script setup lang="ts">
/** Some of the people of a floor, as a list beside it. */
import RoleBadge from '@/components/RoleBadge.vue';
import StateBadge from '@/components/StateBadge.vue';
import { waitLabel, workerLook } from '@/lib/states';
import type { Person } from './model';

defineProps<{
  title: string;
  people: ReadonlyArray<Person & { /** Where they come from, when they are here on a break. */ from?: string | undefined }>;
  /** In place of nobody. */
  none: string;
  /** The one who is open. */
  opened: string | undefined;
}>();
const emit = defineEmits<{ toggle: [id: string]; point: [id: string | undefined] }>();
</script>

<template>
  <section>
    <h3 class="label">{{ title }}</h3>
    <p v-if="people.length === 0" class="muted">{{ none }}</p>
    <button
      v-for="person in people"
      :key="person.id"
      type="button"
      class="item person"
      :aria-pressed="opened === person.id"
      @click="emit('toggle', person.id)"
      @pointerenter="emit('point', person.id)"
      @pointerleave="emit('point', undefined)"
    >
      <b>{{ person.role === 'ceo' ? 'CEO' : person.name }}</b>
      <StateBadge :look="workerLook(person.status)" :state="person.status" />
      <span class="what">
        <RoleBadge :role="person.role" :position="person.position" />
        <span v-if="person.from" class="muted">{{ person.from }}</span>
        <span v-if="person.waitReason" class="muted">{{ waitLabel(person.waitReason) }}</span>
      </span>
    </button>
  </section>
</template>

<style scoped>
.item.person[aria-pressed='true'] { border-color: var(--accent-fg); background: color-mix(in srgb, var(--accent-fill) 12%, transparent); }
.what { grid-column: 1 / -1; display: flex; gap: 8px; align-items: center; font-size: 12px; }
</style>

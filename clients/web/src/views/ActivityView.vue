<script setup lang="ts">
import { computed, ref } from 'vue';
import { live, recentEvents } from '@/api/live';
import { clock, dateTime, eventLabel, eventSummary } from '@/lib/format';
import { useNames } from '@/lib/names';
import type { Tone } from '@/lib/states';

const names = useNames();

const GROUPS: { id: string; label: string; tone: Tone }[] = [
  { id: 'project', label: 'Projects', tone: 'accent' },
  { id: 'task', label: 'Tasks', tone: 'info' },
  { id: 'team', label: 'Teams', tone: 'highlight' },
  { id: 'staff', label: 'Staff', tone: 'highlight' },
  { id: 'worker', label: 'Workers', tone: 'ok' },
  { id: 'message', label: 'Messages', tone: 'accent-2' },
  { id: 'turn', label: 'Turns', tone: 'muted' },
  { id: 'llm', label: 'Model calls', tone: 'muted' },
  { id: 'tool', label: 'Tools', tone: 'muted' },
  { id: 'backend', label: 'Backends', tone: 'danger' },
  { id: 'budget', label: 'Budget', tone: 'warn' },
];
/** Noisy ones start hidden. */
const hidden = ref(new Set(['turn', 'llm', 'tool', 'api']));

function toggle(group: string) {
  const next = new Set(hidden.value);
  if (next.has(group)) next.delete(group);
  else next.add(group);
  hidden.value = next;
}

const groupOf = (type: string) => type.split('.')[0] ?? type;
const toneOf = (type: string): Tone =>
  type.endsWith('failed') || type.endsWith('unavailable') || type.endsWith('exceeded')
    ? 'danger'
    : (GROUPS.find(g => g.id === groupOf(type))?.tone ?? 'muted');

const events = computed(() =>
  recentEvents.value.filter(e => !hidden.value.has(groupOf(e.type)))
);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Activity</h1>
        <p class="sub">
          What happens in the office, as it happens<template v-if="live.seq">, up to event <span class="mono">#{{ live.seq }}</span></template>.
        </p>
      </div>
    </div>
    <div class="row filters" role="group" aria-label="Show">
      <button
        v-for="group in GROUPS"
        :key="group.id"
        type="button"
        class="badge filter"
        :class="[`tone-${group.tone}`, { solid: !hidden.has(group.id) }]"
        :aria-pressed="!hidden.has(group.id)"
        @click="toggle(group.id)"
      >
        {{ group.label }}
      </button>
    </div>
    <p v-if="events.length === 0" class="empty">Nothing yet. Events show up here as they happen.</p>
    <div v-else class="panel events">
      <div v-for="event in events" :key="event.seq" class="event" :class="`tone-${toneOf(event.type)}`">
        <time class="t" :datetime="event.ts" :title="dateTime(event.ts)">{{ clock(event.ts) }}</time>
        <span class="k">{{ eventLabel(event.type) }}</span>
        <span class="what">
          <RouterLink v-if="event.project_id" :to="`/projects/${event.project_id}`">{{ names.project(event.project_id) }}</RouterLink>
          <span v-if="event.project_id" class="muted"> · </span>
          <span class="muted">{{ event.worker_id ? names.worker(event.worker_id) : names.actor(event.actor) }}</span>
          <template v-if="eventSummary(event.data)"><span class="muted"> · </span>{{ eventSummary(event.data) }}</template>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.filter { cursor: pointer; }
.events { padding: 4px var(--space-3); }
.event { display: grid; grid-template-columns: 64px 170px minmax(0, 1fr); gap: 10px; padding: 6px 0; border-bottom: 1px solid var(--border); align-items: baseline; }
.event:last-child { border-bottom: 0; }
.t { font-family: var(--font-mono); color: var(--text-muted); font-size: 11px; }
.k { font-family: var(--font-mono); color: var(--c-fg); font-size: 11px; font-weight: 700; }
.what { overflow-wrap: anywhere; }
@media (max-width: 760px) {
  .event { grid-template-columns: 70px minmax(0, 1fr); }
  .what { grid-column: 1 / -1; }
}
</style>

<script setup lang="ts">
/** The directory: how the office is doing, who is on which floor, and who came and went. */
import { computed } from 'vue';
import { live } from '@/api/live';
import { useArrivals, useStatus } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import StateBadge from '@/components/StateBadge.vue';
import { waitsOf } from '@/lib/backends';
import { dateTime } from '@/lib/format';
import ResumeAll from '@/components/project/ResumeAll.vue';
import { projectLook, roomWait, workerLook } from '@/lib/states';
import { passerOf } from '../behaviour';
import { byState, type Building, type Floor } from '../model';

const props = defineProps<{ building: Building }>();
const emit = defineEmits<{ go: [floor: string] }>();

const status = useStatus();
const arrivals = useArrivals();
const floors = computed(() => props.building.floors.filter(f => f.access === 'open'));
const passed = computed(() =>
  [...(arrivals.data.value ?? [])].reverse().flatMap(event => {
    const passer = passerOf(event);
    return passer === undefined ? [] : [{ ...passer, event, project: nameOf(event.project_id) }];
  })
);
const nameOf = (id: string | undefined) => props.building.floors.find(f => id !== undefined && f.project?.id === id)?.name;
const says = (f: Floor) => (f.people.length === 1 ? '1 person' : `${f.people.length} people`);
const office = computed(() => {
  const s = status.data.value;
  if (live.status === 'offline') return { text: 'The daemon can’t be reached. This is how the office was.', tone: 'danger' };
  if (s === undefined) return undefined;
  if (!s.isActive) return { text: 'The office is closed: no turns are given out.', tone: 'warn' };
  const { running, standing, waiting, faults } = s.scheduler;
  const out = faults.filter(f => f.resumedAt === undefined).map(f => f.backend);
  if (out.length > 0) return { text: `Open, but ${[...new Set(out)].join(', ')} can’t be used now.`, tone: 'warn' };
  const away = waitsOf(s);
  if (away.length > 0) {
    const since = away.map(w => `${w.backend}, which can’t be reached since ${dateTime(w.since)}`).join(', and ');
    return { text: `Open, and waiting for ${since}. Who uses it goes on by themselves once it answers.`, tone: 'warn' };
  }
  const room = roomWait(s);
  const full = room === undefined ? '' : ` ${room.count} waiting for room on this PC: ${room.why}`;
  // A daemon before 0.3.0 doesn't tell which turns stand still
  const working = running.length - (standing?.length ?? 0);
  return { text: `Open. ${working} at work, ${waiting.length} waiting for a turn.${full}`, tone: 'ok' };
});
</script>

<template>
  <ErrorNote :error="status.error.value" />
  <p v-if="office" class="note" :class="`tone-${office.tone}`">{{ office.text }}</p>
  <ResumeAll />
  <ul class="floors">
    <li v-for="floor in floors" :key="floor.id">
      <button type="button" class="line" @click="emit('go', floor.id)">
        <span class="no mono">{{ floor.no }}</span>
        <b>{{ floor.name }}</b>
        <StateBadge v-if="floor.project" :look="projectLook(floor.project.status)" />
        <span class="facts">
          <span v-if="floor.waiting.length" class="badge tone-highlight">{{ floor.waiting.length }} for you</span>
          <span v-for="{ status: s, count } in byState(floor.people)" :key="s" class="badge" :class="`tone-${workerLook(s).tone}`">
            <component :is="workerLook(s).icon" aria-hidden="true" />{{ count }}<span class="sr-only"> {{ workerLook(s).label }}</span>
          </span>
          <span class="muted">{{ says(floor) }}</span>
        </span>
      </button>
    </li>
  </ul>
  <section class="stack">
    <h3 class="label">Came and went</h3>
    <ErrorNote :error="arrivals.error.value" />
    <p v-if="arrivals.data.value && passed.length === 0" class="muted">Nobody yet. A team is hired once you approve it.</p>
    <p v-for="p in passed" :key="p.event.seq" class="passed">
      <b>{{ p.name }}</b> {{ p.way === 'in' ? 'was hired' : 'left' }}<template v-if="p.way === 'in' && p.position"> as {{ p.position }}</template><template v-if="p.project">, {{ p.project }}</template>
      <span class="muted"> · <RelTime :at="p.event.ts" /></span>
    </p>
  </section>
</template>

<style scoped>
.floors { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.line {
  width: 100%; display: flex; align-items: center; gap: 10px; padding: 6px 10px; cursor: pointer; text-align: left;
  background: none; color: var(--text); border: 1px solid var(--border); border-radius: var(--radius); font: 400 13px/18px var(--font-ui);
}
.line:hover { border-color: var(--border-strong); }
.no { min-width: 22px; color: var(--text-muted); }
.line b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.facts { margin-left: auto; display: flex; align-items: center; gap: 6px; white-space: nowrap; font-size: 12px; }
.passed { margin: 0; font-size: 13px; }
</style>

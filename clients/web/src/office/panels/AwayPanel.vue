<script setup lang="ts">
/** The note at the reception: what happened while the user was away, and what waits now. */
import { ArrowRight, CircleCheck, TriangleAlert, Users } from '@lucide/vue';
import { computed } from 'vue';
import RelTime from '@/components/RelTime.vue';
import type { Away, Happened } from '../away';
import type { Waiting } from '../model';
import type { Target } from '../things';

const props = defineProps<{ away: Away | undefined; waiting: readonly Waiting[] }>();
const emit = defineEmits<{ goto: [target: Target] }>();

const PARTS = [
  { kind: 'finished', title: 'Finished', icon: CircleCheck, tone: 'ok' },
  { kind: 'failed', title: 'Went wrong', icon: TriangleAlert, tone: 'danger' },
  { kind: 'people', title: 'People', icon: Users, tone: 'info' },
] as const;
const parts = computed(() =>
  PARTS.map(p => ({ ...p, lines: props.away?.happened.filter((h: Happened) => h.kind === p.kind) ?? [] })).filter(p => p.lines.length > 0)
);
</script>

<template>
  <p v-if="parts.length === 0" class="empty">Nothing happened that you haven’t seen.</p>
  <p v-else class="muted since">Since <RelTime :at="away!.since" /><template v-if="away!.more">, and more than fits here</template>.</p>
  <section v-for="{ kind, title, icon, tone, lines } in parts" :key="kind" class="stack">
    <h3 class="label" :class="`tone-${tone}`"><component :is="icon" aria-hidden="true" />{{ title }}</h3>
    <template v-for="line in lines" :key="line.text">
      <button v-if="line.to" type="button" class="line" @click="emit('goto', line.to)">
        <span>{{ line.text }}</span><ArrowRight aria-hidden="true" />
      </button>
      <p v-else class="line">{{ line.text }}</p>
    </template>
  </section>
  <button type="button" class="button" :class="{ primary: waiting.length > 0 }" @click="emit('goto', { floor: 'penthouse', thing: 'tray' })">
    {{ waiting.length === 0 ? 'Nothing waits for you' : `Open your tray: ${waiting.length} for you` }}
  </button>
</template>

<style scoped>
.since { margin: 0; }
h3 { display: flex; align-items: center; gap: 6px; }
h3 svg { width: 14px; height: 14px; color: var(--c-fg); }
.line {
  margin: 0; display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 6px 10px; text-align: left; overflow-wrap: anywhere;
  background: none; color: var(--text); border: 1px solid var(--border); border-radius: var(--radius); font: 400 13px/18px var(--font-ui);
}
button.line { cursor: pointer; }
button.line:hover { border-color: var(--border-strong); }
.line svg { flex: none; width: 14px; height: 14px; color: var(--text-muted); }
</style>

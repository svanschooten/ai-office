<script setup lang="ts">
/** The note at the reception: what happened while the user was away, and what waits now. */
import { ArrowRight, CircleCheck, TriangleAlert, Users } from '@lucide/vue';
import { computed } from 'vue';
import { api } from '@/api/client';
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

/** What the manager wrote when the project was completed; else the project's floor. */
async function open(line: Happened) {
  if (line.completed !== undefined) {
    const summary = await api
      .getMessages({ project: line.completed, from: 'ceo', to: 'user', intent: 'notification', last: 50 })
      // The subject the office gives it, or a small job (oversight.ts)
      .then(page => page.items.filter(m => m.subject === 'Project Completed' || m.subject === 'Job done').at(-1), () => undefined);
    if (summary !== undefined) return emit('goto', { floor: 'lobby', message: summary.id });
  }
  if (line.to !== undefined) emit('goto', line.to);
}
</script>

<template>
  <p v-if="parts.length === 0" class="empty">Nothing happened that you haven’t seen.</p>
  <p v-else class="muted since">Since <RelTime :at="away!.since" /><template v-if="away!.more">, and more than fits here</template>.</p>
  <section v-for="{ kind, title, icon, tone, lines } in parts" :key="kind" class="stack">
    <h3 class="label" :class="`tone-${tone}`"><component :is="icon" aria-hidden="true" />{{ title }}</h3>
    <template v-for="line in lines" :key="line.text">
      <button v-if="line.to || line.completed" type="button" class="line" @click="open(line)">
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

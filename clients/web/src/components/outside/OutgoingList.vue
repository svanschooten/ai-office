<script setup lang="ts">
/** What workers sent out. All of it is others' text: shown as plain text, never as markup or a link. */
import type { Outgoing } from '@svanschooten/ai-office-contract';
import { reactive, ref } from 'vue';
import { useOutgoing } from '@/api/queries';
import ErrorNote from '../ErrorNote.vue';
import RelTime from '../RelTime.vue';
import { visibleLine } from '@/lib/connections';
import { KINDS } from '@/lib/outside';

const CUT = 200;
const props = defineProps<{ project: string }>();
const open = ref(false);
const sent = useOutgoing(() => props.project, open);
const whole = reactive(new Set<number>());
const textOf = ({ target, sent }: Outgoing) => visibleLine(sent === undefined ? target : `${target} ${JSON.stringify(sent)}`);
</script>

<template>
  <div class="stack">
    <button type="button" class="button small toggle" :aria-expanded="open" @click="open = !open">What went out</button>
    <template v-if="open">
      <ErrorNote :error="sent.error.value" />
      <p v-if="sent.data.value?.length === 0" class="muted hint">Nothing went out since this project had a connection.</p>
      <ul v-else-if="sent.data.value" class="went">
        <li v-for="o in sent.data.value" :key="o.number">
          <span class="muted"><RelTime :at="o.at" /> · {{ KINDS[o.kind] }}</span>
          <span class="mono what">{{ whole.has(o.number) || textOf(o).length <= CUT ? textOf(o) : `${textOf(o).slice(0, CUT)}…` }}</span>
          <button v-if="textOf(o).length > CUT && !whole.has(o.number)" type="button" class="button small ghost" @click="whole.add(o.number)">Show all</button>
        </li>
      </ul>
      <p v-if="sent.data.value?.length === 100" class="muted hint">These are the latest 100.</p>
    </template>
  </div>
</template>

<style scoped>
.toggle { justify-self: start; }
.went { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--space-2); font-size: 12px; }
.went li { display: grid; gap: 2px; min-width: 0; justify-items: start; }
.what { overflow-wrap: anywhere; white-space: pre-wrap; }
.hint { margin: 0; font-size: 13px; }
</style>

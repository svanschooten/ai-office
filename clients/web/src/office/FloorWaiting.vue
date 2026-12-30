<script setup lang="ts">
/** What waits for the user on the floor shown or in the whole office: each leads to where it is settled. */
import { ArrowRight, MessageSquare } from '@lucide/vue';
import { computed } from 'vue';
import { projectFloorId, type Floor, type Waiting } from './model';
import type { Target } from './things';

const props = defineProps<{ waiting: readonly Waiting[]; /** None for the whole building. */ floor: Floor | undefined }>();
const emit = defineEmits<{ goto: [target: Target]; /** Someone on this floor. */ chat: [person: string] }>();

const TITLES: Partial<Record<Floor['kind'], string>> = { penthouse: 'In your tray', hr: 'On the pinboard' };
const title = computed(() => (props.floor && TITLES[props.floor.kind]) ?? 'Waits for you');

/** Where it is decided: a team, plan or checkpoint at its project's meeting table, a message where the user is, the rest in the tray. */
function targetOf({ id, kind, projectId }: Waiting): Target {
  if ((kind === 'team' || kind === 'plan' || kind === 'checkpoint') && projectId !== undefined) return { floor: projectFloorId(projectId), thing: 'plan' };
  if (kind === 'message') return { floor: props.floor?.id ?? 'penthouse', message: id };
  return props.floor?.kind === 'hr' ? { floor: 'hr', thing: 'pinboard' } : { floor: 'penthouse', thing: 'tray' };
}
/** A worker of this floor who wrote it: they are answered here. */
const writerOf = (w: Waiting) =>
  [...(props.floor?.people ?? []), ...(props.floor?.away ?? [])].find(p => p.id === w.from && p.role !== 'ceo')?.id;
const items = computed(() => props.waiting.map(w => ({ ...w, key: `${w.kind} ${w.id}`, writer: writerOf(w), target: targetOf(w) })));
</script>

<template>
  <section v-if="items.length">
    <h3 class="label">{{ title }}</h3>
    <template v-for="{ key, text, writer, target } in items" :key="key">
      <button v-if="writer" type="button" class="item writer" @click="emit('chat', writer)">
        <span>{{ text }}</span><MessageSquare aria-hidden="true" />
      </button>
      <button v-else type="button" class="item target" @click="emit('goto', target)">
        <span>{{ text }}</span><ArrowRight aria-hidden="true" />
      </button>
    </template>
  </section>
</template>

<script setup lang="ts">
/**
 * What a click on a floor opens, over the drawing: someone on it, or one of
 * its things. It leaves the rest of the page usable, so it isn't modal.
 */
import { X } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import ProjectMessages from '@/components/project/ProjectMessages.vue';
import StateBadge from '@/components/StateBadge.vue';
import { workerLook } from '@/lib/states';
import type { Floor } from '../model';
import { THINGS, type Opened } from '../things';
import BoardPanel from './BoardPanel.vue';
import DonePanel from './DonePanel.vue';
import PersonPanel from './PersonPanel.vue';

const props = defineProps<{
  opened: Opened;
  floor: Floor;
  /** On the left, for someone who is on the right. */
  left: boolean;
}>();
const emit = defineEmits<{ close: [] }>();

const person = computed(() =>
  props.opened.kind === 'person' ? props.floor.people.find(p => p.id === props.opened.id) : undefined
);
const title = computed(() => {
  if (props.opened.kind === 'thing') return THINGS[props.opened.id].name;
  return person.value?.role === 'ceo' ? 'CEO' : (person.value?.name ?? 'Someone');
});

// The keyboard follows into the panel, to the part that PgUp and PgDn scroll,
// and back to where it was
const root = ref<HTMLElement | null>(null);
const content = ref<HTMLElement | null>(null);
const from = document.activeElement;
onMounted(() => content.value?.focus({ preventScroll: true }));
onBeforeUnmount(() => {
  if (root.value?.contains(document.activeElement) && from instanceof HTMLElement && from.isConnected) {
    from.focus({ preventScroll: true });
  }
});
</script>

<template>
  <section ref="root" class="opened" :class="{ aside: opened.kind === 'person', left }" role="dialog" :aria-label="title">
    <header>
      <h2>{{ title }}</h2>
      <span v-if="opened.kind === 'thing'" class="muted about">{{ THINGS[opened.id].about }}</span>
      <StateBadge v-if="person && person.role !== 'ceo'" :look="workerLook(person.status)" :state="person.status" />
      <button type="button" class="button small ghost close" aria-label="Close" @click="emit('close')">
        <X aria-hidden="true" />
      </button>
    </header>
    <div ref="content" class="content" tabindex="-1">
      <PersonPanel v-if="opened.kind === 'person'" :key="opened.id" :opened="opened" :project="floor.project" />
      <template v-else-if="floor.project">
        <ProjectMessages v-if="opened.id === 'postbox'" :project-id="floor.project.id" />
        <DonePanel v-else-if="opened.id === 'boxes'" :project-id="floor.project.id" />
        <BoardPanel
          v-else
          :key="opened.id"
          :project-id="floor.project.id"
          :first="opened.id === 'plan' ? 'plan' : 'tasks'"
        />
      </template>
    </div>
  </section>
</template>

<style scoped>
.opened {
  position: absolute; z-index: 3; inset: var(--space-3) var(--space-3) auto; max-height: calc(100% - 2 * var(--space-3)); display: flex; flex-direction: column; min-height: 0;
  background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--radius);
  box-shadow: 0 8px 30px rgb(0 0 0 / 0.35);
}
/* Beside the people it is about, as far as it can be */
.opened.aside { left: auto; width: 350px; }
.opened.aside.left { left: var(--space-3); right: auto; }
header { display: flex; align-items: center; gap: var(--space-2); padding: 8px 8px 8px 14px; border-bottom: 1px solid var(--border); }
h2 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.about { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.close { margin-left: auto; padding-inline: 6px; }
.content { min-height: 0; overflow: auto; display: grid; gap: var(--space-3); align-content: start; padding: var(--space-3); outline: none; }
.content > * { min-width: 0; }
</style>

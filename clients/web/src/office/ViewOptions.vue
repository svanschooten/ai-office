<script setup lang="ts">
/** How much of the screen the building gets. */
import { Fullscreen, PanelLeft, RectangleHorizontal } from '@lucide/vue';
import { hasFullscreen, drawLess, room, setDrawLess, setRoom, type Room } from './view-options';

const OPTIONS: ReadonlyArray<{ id: Room; name: string; about: string; icon: typeof Fullscreen }> = [
  { id: 'normal', name: 'Normal', about: 'Normal: with the menu beside it', icon: PanelLeft },
  { id: 'theatre', name: 'Theatre', about: 'Theatre: the menu folds away', icon: RectangleHorizontal },
  { id: 'fullscreen', name: 'Fullscreen', about: 'Fullscreen: only the building', icon: Fullscreen },
];
const options = OPTIONS.filter(o => o.id !== 'fullscreen' || hasFullscreen());
</script>

<template>
  <div class="options">
    <div class="segmented" role="group" aria-label="View">
      <button v-for="{ id, name, about, icon } in options" :key="id" type="button" :title="about" :aria-pressed="room === id" @click="setRoom(id)">
        <component :is="icon" aria-hidden="true" /><span class="sr-only">{{ name }}</span>
      </button>
    </div>
    <button type="button" class="button small" :aria-pressed="drawLess" title="Draw less: fewer frames and no movement for show, which leaves more of this computer for a local model" @click="setDrawLess(!drawLess)">Draw less</button>
  </div>
</template>

<style scoped>
.options { display: flex; align-items: center; }
.segmented { display: flex; margin: 0 8px; }
.segmented button { flex: 1; justify-content: center; }
.button[aria-pressed='true'] { background: color-mix(in srgb, var(--accent-fill) 16%, transparent); border-color: var(--accent-fg); color: var(--accent-fg); }
</style>

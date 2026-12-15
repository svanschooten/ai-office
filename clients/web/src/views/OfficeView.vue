<script setup lang="ts">
/**
 * The office building (design/GAME.md), spike: one project floor from a
 * Tiled map, recolored for the theme, with walking figures. Nothing comes
 * from the API yet; clicks only say what they would open.
 */
import { MousePointerClick, Move, ZoomIn } from '@lucide/vue';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { theme } from '@/lib/theme';
import type { OfficeGame } from '@/office/game';
import { themeName } from '@/office/palette';

const stage = ref<HTMLElement | null>(null);
const opened = ref<{ opens: string; name: string } | null>(null);
const failed = ref<string | null>(null);
const wide = window.matchMedia('(min-width: 1024px)');
const isWide = ref(wide.matches);
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
let game: OfficeGame | undefined;

const OPENS: Record<string, string> = {
  whiteboard: 'the project: brief, plan and task board',
  postbox: "the project's message board",
  desk: "the worker's chat and state",
  worker: 'the worker panel: chat, pause, resume, terminate',
  plan: 'the plan',
  boxes: 'the finished tasks',
};

async function start(element: HTMLElement) {
  try {
    const { startGame } = await import('@/office/game');
    // Left, or too narrow, while it loaded
    if (stage.value !== element) return;
    game = startGame(element, {
      theme: themeName(theme.style, theme.mode),
      still: motion.matches,
      base: `${import.meta.env.BASE_URL}office/`,
      onOpen: (opens, name) => (opened.value = { opens, name }),
    });
  } catch (error) {
    failed.value = error instanceof Error ? error.message : String(error);
  }
}

function stop() {
  game?.destroy();
  game = undefined;
  opened.value = null;
  failed.value = null;
}

const onWide = () => (isWide.value = wide.matches);
const onMotion = () => game?.setStill(motion.matches);

onMounted(() => {
  wide.addEventListener('change', onWide);
  motion.addEventListener('change', onMotion);
});
onBeforeUnmount(() => {
  wide.removeEventListener('change', onWide);
  motion.removeEventListener('change', onMotion);
  stop();
});
// The stage comes and goes with the window's width, and the game with it
watch(stage, element => {
  stop();
  if (element !== null) void start(element);
});
watch(
  () => themeName(theme.style, theme.mode),
  name => game?.setTheme(name)
);
</script>

<template>
  <div class="office">
    <p v-if="!isWide" class="note tone-warn narrow">
      The building needs a screen at least 1024 pixels wide. Every page in the menu works here.
    </p>
    <template v-else>
      <div ref="stage" class="stage" aria-label="Project floor" />
      <header class="hud title panel">
        <strong>Atlas</strong>
        <span class="muted">Project floor · spike with placeholder art</span>
      </header>
      <p v-if="failed" class="hud note tone-danger failed" role="alert">{{ failed }}</p>
      <aside v-if="opened" class="hud panel opened" aria-live="polite">
        <strong>{{ opened.name }}</strong>
        <span class="muted">Opens {{ OPENS[opened.opens] ?? opened.opens }}.</span>
      </aside>
      <footer class="hud hints muted">
        <span><MousePointerClick aria-hidden="true" /> Click a worker or an object</span>
        <span><Move aria-hidden="true" /> Drag to look around</span>
        <span><ZoomIn aria-hidden="true" /> Wheel to zoom</span>
      </footer>
    </template>
  </div>
</template>

<style scoped>
.office { position: relative; height: calc(100vh - 45px); overflow: hidden; }
.stage { position: absolute; inset: 0; }
.stage :deep(canvas) { display: block; image-rendering: pixelated; }
.hud { position: absolute; z-index: 1; }
.title { top: var(--space-3); left: var(--space-3); display: flex; gap: var(--space-2); align-items: baseline; padding: 8px 12px; }
.opened { bottom: 44px; left: var(--space-3); display: grid; gap: 2px; padding: 10px 14px; max-width: 360px; }
.failed { top: 64px; left: var(--space-3); }
.hints { bottom: var(--space-2); left: var(--space-3); display: flex; gap: var(--space-4); font-size: 12px; }
.hints span { display: inline-flex; gap: 6px; align-items: center; }
.hints svg { width: 14px; height: 14px; }
.narrow { margin: var(--space-4); }
</style>

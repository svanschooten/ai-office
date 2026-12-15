<script setup lang="ts">
/**
 * The office building (design/GAME.md): the elevator, the floor or the whole
 * building drawn by the game, and who is there. The address says which floor:
 * `/office?floor=penthouse`.
 */
import { ArrowRight, MousePointerClick, Move, Mouse, Users } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { may } from '@/api/client';
import { useInbox, usePendingStaff, useSnapshot, useStatus } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import { theme } from '@/lib/theme';
import ElevatorPanel from '@/office/ElevatorPanel.vue';
import FloorPanel from '@/office/FloorPanel.vue';
import type { LabelPlace, OfficeGame, View } from '@/office/game';
import { buildingOf, floorById, nextFloor } from '@/office/model';
import { themeName } from '@/office/palette';
import { storeyOf } from '@/office/stack';

const route = useRoute();
const router = useRouter();
const snapshot = useSnapshot();
const inbox = useInbox();
const staff = usePendingStaff();
const status = useStatus();

const stage = ref<HTMLElement | null>(null);
const failed = ref<string | null>(null);
const wide = window.matchMedia('(min-width: 1024px)');
const isWide = ref(wide.matches);
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
let game: OfficeGame | undefined;

const building = computed(() => {
  const office = snapshot.data.value;
  if (office === undefined) return undefined;
  return buildingOf(
    {
      projects: office.projects,
      workers: office.workers,
      // A daemon older than this page has the CEO in its status alone
      ceo: office.ceo ?? status.data.value?.ceo,
      inbox: inbox.data.value,
      staff: staff.data.value,
    },
    { admin: may('admin') }
  );
});

/** The floor shown; none for the whole building. */
const floor = computed(() => {
  const id = route.query['floor'];
  if (building.value === undefined || typeof id !== 'string') return undefined;
  const found = floorById(building.value, id);
  return found?.access === 'open' ? found : undefined;
});

const hovered = ref<string | undefined>();
const marked = ref<string | undefined>();
/** An object on the floor that was clicked. */
const opened = ref<{ opens: string; name: string } | undefined>();
const labels = ref<LabelPlace[]>([]);

const storeys = computed(() => building.value?.floors.map(storeyOf) ?? []);
const view = computed<View>(() =>
  floor.value === undefined
    ? { kind: 'building', storeys: storeys.value, marked: hovered.value }
    : {
        kind: 'floor',
        id: floor.value.id,
        map: floor.value.kind === 'project' ? 'project' : 'room',
        people: floor.value.people,
        marked: marked.value,
      }
);

/** To a floor, or out to the whole building. Stepping along leaves no trail in the history. */
function go(id: string | undefined, { step = false } = {}) {
  const to = { path: '/office', query: id === undefined ? {} : { floor: id } };
  void (step ? router.replace(to) : router.push(to));
}
function step(up: boolean) {
  if (building.value === undefined) return;
  const next = nextFloor(building.value, floor.value?.id, up);
  if (next !== undefined) go(next.id, { step: floor.value !== undefined });
}
function onKey(event: KeyboardEvent) {
  if (!isWide.value || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    // In a long list of people these keys scroll it
    const list = event.target instanceof Element ? event.target.closest('.side') : null;
    if (list !== null && list.scrollHeight > list.clientHeight) return;
    step(event.key === 'PageUp');
  }
  else if (event.key === 'Escape' && floor.value !== undefined) go(undefined);
  else return;
  event.preventDefault();
}

/** The labels lie over the drawing: what the wheel does on them is for it. */
function passWheel(event: WheelEvent) {
  stage.value?.querySelector('canvas')?.dispatchEvent(new WheelEvent(event.type, event));
}

/** What an object on a project's floor will open; its page has it until then. */
const OPENS: Record<string, string> = {
  whiteboard: 'The brief, the plan and the task board',
  postbox: 'The project’s messages',
  plan: 'The plan',
  boxes: 'Finished tasks',
};

async function start(element: HTMLElement) {
  try {
    const { startGame } = await import('@/office/game');
    // Left, or too narrow, while it loaded
    if (stage.value !== element) return;
    game = startGame(element, {
      theme: themeName(theme.style, theme.mode),
      still: motion.matches,
      view: view.value,
      base: `${import.meta.env.BASE_URL}office/`,
      onFloor: go,
      onHover: id => (hovered.value = id),
      onLabels: places => (labels.value = places),
      onPerson: id => (marked.value = id),
      onOpen: (opens, name) => (opened.value = { opens, name }),
      onStep: step,
      onOut: () => go(undefined),
      onFail: message => (failed.value = message),
    });
  } catch (error) {
    failed.value = error instanceof Error ? error.message : String(error);
  }
}

function stop() {
  game?.destroy();
  game = undefined;
  opened.value = undefined;
  failed.value = null;
  labels.value = [];
}

const onWide = () => (isWide.value = wide.matches);
const onMotion = () => game?.setStill(motion.matches);

onMounted(() => {
  wide.addEventListener('change', onWide);
  motion.addEventListener('change', onMotion);
  window.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  wide.removeEventListener('change', onWide);
  motion.removeEventListener('change', onMotion);
  window.removeEventListener('keydown', onKey);
  stop();
});
// The stage comes and goes with the window's width, and the game with it
watch(stage, element => {
  stop();
  if (element !== null) void start(element);
});
watch(view, now => game?.show(now));
watch(
  () => floor.value?.id,
  () => {
    hovered.value = undefined;
    marked.value = undefined;
    opened.value = undefined;
  }
);
watch(
  () => themeName(theme.style, theme.mode),
  name => game?.setTheme(name)
);

const labelled = computed(() =>
  floor.value !== undefined || building.value === undefined
    ? []
    : labels.value.flatMap(({ id, x, y }) => {
        const found = floorById(building.value!, id);
        return found === undefined ? [] : [{ floor: found, style: { left: `${x}px`, top: `${y}px` } }];
      })
);
</script>

<template>
  <p v-if="!isWide" class="note tone-warn narrow">
    The building needs a screen at least 1024 pixels wide. Every page in the menu works here.
  </p>
  <div v-else-if="building" class="office">
    <ElevatorPanel :building="building" :here="floor?.id" :hovered="hovered" @go="go" @hover="hovered = $event" />
    <div class="middle">
      <div ref="stage" class="stage" :aria-label="floor ? floor.name : 'The whole building'" role="img" />
      <!-- For the mouse: the elevator has the same floors as buttons -->
      <div class="labels" aria-hidden="true" @wheel.prevent="passWheel">
        <div
          v-for="{ floor: f, style } in labelled"
          :key="f.id"
          class="tag"
          :class="[f.access, { hovered: f.id === hovered }]"
          :style="style"
          @click="f.access === 'open' && go(f.id)"
          @pointerenter="hovered = f.id"
          @pointerleave="hovered = undefined"
        >
          <span class="no">{{ f.no }}</span>
          <b>{{ f.name }}</b>
          <span v-if="f.access === 'soon'" class="muted">soon</span>
          <span v-else-if="f.access === 'locked'" class="muted">admin</span>
          <template v-else>
            <span v-if="f.people.length" class="muted count-of"><Users />{{ f.people.length }}</span>
            <span v-if="f.waiting.length" class="badge tone-highlight">{{ f.waiting.length }} for you</span>
          </template>
        </div>
      </div>
      <p v-if="failed" class="hud note tone-danger failed" role="alert">{{ failed }}</p>
      <div v-if="opened && floor?.project" class="hud panel opened" aria-live="polite">
        <span>{{ OPENS[opened.opens] ?? opened.name }}</span>
        <RouterLink :to="`/projects/${floor.project.id}`" class="button small">
          On the project page<ArrowRight aria-hidden="true" />
        </RouterLink>
      </div>
      <footer class="hud hints muted">
        <span><MousePointerClick aria-hidden="true" />{{ floor ? 'Click a person or an object' : 'Click a floor' }}</span>
        <span><Move aria-hidden="true" />Drag to look around</span>
        <span><Mouse aria-hidden="true" />{{ floor ? 'Wheel: next floor, with Ctrl: zoom' : 'Ctrl + wheel: zoom' }}</span>
      </footer>
    </div>
    <FloorPanel :building="building" :floor="floor" :marked="marked" @mark="marked = $event" />
  </div>
  <div v-else class="page">
    <ErrorNote :error="snapshot.error.value" />
  </div>
</template>

<style scoped>
.office { display: grid; grid-template-columns: 210px minmax(0, 1fr) 270px; height: calc(100vh - 45px); overflow: hidden; }
/* Too narrow for three columns: the people go below the drawing, which needs some 640 pixels */
@media (max-width: 1279px) {
  .office { grid-template: minmax(0, 1fr) min(210px, 30%) / 190px minmax(0, 1fr); }
  .office > :first-child { grid-row: 1 / -1; }
}
.middle { position: relative; min-width: 0; overflow: hidden; }
.stage { position: absolute; inset: 0; }
.stage :deep(canvas) { display: block; image-rendering: pixelated; }
.hud { position: absolute; z-index: 2; }
.labels { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.tag {
  position: absolute; transform: translateY(-50%); display: flex; align-items: center; gap: 6px; white-space: nowrap;
  padding: 1px 8px 1px 3px; font-size: 12px; line-height: 18px; pointer-events: auto;
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
}
.tag.open { cursor: pointer; }
.tag.soon { opacity: 0.7; }
.tag.hovered { border-color: var(--accent-fg); }
.tag b { max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
.tag .no {
  min-width: 24px; font: 700 11px/16px var(--font-mono); text-align: center; color: var(--text-muted);
  border: 1px solid var(--border-strong); border-radius: var(--radius-badge);
}
.tag .badge { padding: 0 5px; font-size: 9px; }
.count-of { display: inline-flex; align-items: center; gap: 3px; }
.count-of svg { width: 11px; height: 11px; }
.opened { top: var(--space-3); left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: var(--space-3); padding: 8px 8px 8px 14px; white-space: nowrap; }
.failed { top: var(--space-3); left: var(--space-3); right: var(--space-3); }
.hints { bottom: var(--space-2); left: var(--space-3); display: flex; flex-wrap: wrap; gap: 2px var(--space-4); font-size: 12px; pointer-events: none; }
.hints span { display: inline-flex; gap: 6px; align-items: center; }
.hints svg { width: 14px; height: 14px; }
.narrow { margin: var(--space-4); }
</style>

<script setup lang="ts">
/**
 * The office building (design/GAME.md): the elevator, the floor or the whole
 * building drawn by the game, and who is there. The address says which floor:
 * `/office?floor=penthouse`.
 */
import { MousePointerClick, Move, Mouse } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { may } from '@/api/client';
import { live } from '@/api/live';
import { useInbox, usePendingStaff, useSnapshot, useStatus, useTasks } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import { remember, remembered } from '@/lib/storage';
import { theme } from '@/lib/theme';
import { useAway } from '@/office/away';
import { meets } from '@/office/behaviour';
import { useBreaks } from '@/office/breaks';
import ElevatorPanel from '@/office/ElevatorPanel.vue';
import FloorLabels from '@/office/FloorLabels.vue';
import { useFloorSigns } from '@/office/floor-signs';
import FloorPanel from '@/office/FloorPanel.vue';
import type { LabelPlace, OfficeGame, View } from '@/office/game';
import { useHappenings } from '@/office/happenings';
import { text, useKeyboard } from '@/office/keyboard';
import { buildingOf, floorById, nextFloor, personById, workOf } from '@/office/model';
import { leaveFullscreen, room, shell, showBuilding } from '@/office/view-options';
import { themeName } from '@/office/palette';
import OpenPanel from '@/office/panels/OpenPanel.vue';
import { readSeats, writeSeats } from '@/office/seats';
import { storeyOf } from '@/office/stack';
import { isThing, thing, type Opened, type Target } from '@/office/things';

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

const { resting, outside } = useBreaks();

/** Who is on a break is known, or can't be: before that everyone would get up and leave as the page opens. */
const settled = computed(() => live.known || live.status === 'offline');
const building = computed(() => {
  const office = snapshot.data.value;
  if (office === undefined || !settled.value) return undefined;
  return buildingOf(
    {
      projects: office.projects,
      workers: office.workers,
      // A daemon older than this page has the CEO in its status alone
      ceo: office.ceo ?? status.data.value?.ceo,
      inbox: inbox.data.value,
      staff: staff.data.value,
      resting: resting.value,
      outside: outside.value,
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
const labels = ref<LabelPlace[]>([]);
/** Someone on the floor the pointer is over, there or in the list, or something on the wall. */
const pointed = ref<string | undefined>();
/** What was clicked on the floor; someone who goes to another floor stays open, until they leave the office. */
const chosen = ref<Opened | undefined>();
const opened = computed(() => {
  const what = chosen.value;
  if (what === undefined || floor.value === undefined) return undefined;
  // Read wherever the user is
  if (what.kind === 'message') return what;
  const there = what.kind === 'thing' ? thing(what.id).on === floor.value.kind : someone.value !== undefined;
  return there ? what : undefined;
});
const someone = computed(() =>
  building.value === undefined || chosen.value?.kind !== 'person' ? undefined : personById(building.value, chosen.value.id)
);

/** Someone on the right half has their panel on the left, so that it doesn't cover them. */
const onRight = ref(false);
watch(opened, what => {
  const at = labels.value.find(l => l.id === what?.id);
  onRight.value = at !== undefined && at.x > (stage.value?.clientWidth ?? 0) / 2;
});

const tasks = useTasks(
  () => floor.value?.project?.id ?? '',
  () => floor.value?.project !== undefined
);
/** For the whiteboard and the boxes. */
const work = computed(() =>
  floor.value?.project === undefined || tasks.data.value === undefined ? undefined : workOf(tasks.data.value)
);

const { away, unread, read } = useAway(() => snapshot.data.value?.projects ?? []);
watch(() => opened.value?.id, id => {
  if (id === 'note') read();
});
const { signs, hung, undeliverable, proposals, facts, delivered, stopped, archived } = useFloorSigns(building, floor, unread);
/** The lobby's lights go out when the daemon is gone, and nobody works in a penthouse the token doesn't show. */
const dark = computed(() =>
  floor.value?.kind === 'lobby' ? live.status === 'offline' : floor.value?.kind === 'penthouse' && floor.value.people.length === 0
);
const storeys = computed(() => building.value?.floors.map(storeyOf) ?? []);
const view = computed<View>(() =>
  floor.value === undefined
    ? { kind: 'building', storeys: storeys.value, marked: hovered.value }
    : {
        kind: 'floor',
        id: floor.value.id,
        map: floor.value.kind,
        people: floor.value.people,
        away: floor.value.away,
        meeting: meets(floor.value.project?.status),
        work: work.value,
        signs: signs.value,
        dark: dark.value,
        marked: opened.value?.kind === 'person' ? opened.value.id : undefined,
      }
);

/** What to open on the floor that is gone to. */
let next: Opened | undefined;
/** To a floor, or out to the whole building. Stepping along leaves no trail in the history. */
function go(id: string | undefined, { step = false } = {}) {
  next = undefined;
  // There already: back to all of it, after looking around
  if (id === undefined && floor.value === undefined) {
    game?.overview();
    if (route.query['floor'] === undefined) return;
  }
  const to = { path: '/office', query: id === undefined ? {} : { floor: id } };
  void (step ? router.replace(to) : router.push(to));
}
/** To a thing, someone or a message, on this floor or another. */
function goTo({ floor: id, thing: what, message, person }: Target) {
  const open: Opened | undefined =
    message !== undefined ? { kind: 'message', id: message } : person !== undefined ? { kind: 'person', id: person } : what === undefined ? undefined : { kind: 'thing', id: what };
  if (floor.value?.id === id) {
    chosen.value = open;
    return;
  }
  go(id);
  next = open;
}
function step(up: boolean) {
  if (building.value === undefined) return;
  const next = nextFloor(building.value, floor.value?.id, up);
  if (next !== undefined) go(next.id, { step: floor.value !== undefined });
}
useKeyboard({
  active: () => isWide.value,
  step,
  // One step at a time
  out: [
    { when: () => shell.menu, leave: () => (shell.menu = false) },
    { when: () => floor.value === undefined && room.value === 'fullscreen', leave: () => void leaveFullscreen() },
    text,
    { when: () => opened.value !== undefined, leave: () => (chosen.value = undefined) },
    { when: () => floor.value !== undefined, leave: () => go(undefined) },
  ],
});

/** The labels lie over the drawing: what the wheel does on them is for it. */
function passWheel(event: WheelEvent) {
  stage.value?.querySelector('canvas')?.dispatchEvent(new WheelEvent(event.type, event));
}

/** Each browser keeps its own seating. */
const SEATS = 'aio.office.seats';

async function start(element: HTMLElement) {
  try {
    const { startGame } = await import('@/office/game');
    // Left, or too narrow, while it loaded
    if (stage.value !== element) return;
    game = startGame(element, {
      theme: themeName(theme.style, theme.mode),
      still: motion.matches,
      view: view.value,
      seats: readSeats(remembered(SEATS)),
      base: `${import.meta.env.BASE_URL}office/`,
      onFloor: go,
      onHover: id => (hovered.value = id),
      onLabels: places => (labels.value = places),
      onPerson: id => (chosen.value = { kind: 'person', id }),
      onPoint: id => (pointed.value = id),
      onOpen: opens => {
        // One of several, such as a project's meter
        const [id = '', which] = opens.split(/:(.*)/, 2);
        if (isThing(id)) chosen.value = { kind: 'thing', id, ...(which === undefined ? {} : { which }) };
      },
      onSay: (id, text, message) => bubbles.show(id, { kind: 'say', text, message }),
      onSeats: seats => {
        const floors = building.value?.floors.map(f => f.id) ?? [];
        remember(SEATS, writeSeats(seats, floors));
      },
      onStep: step,
      onOut: () => go(undefined),
      onFail: message => (failed.value = message),
    });
  } catch (error) {
    failed.value = error instanceof Error ? error.message : String(error);
  }
}

const { bubbles, passing, clear } = useHappenings(floor, reaction => game?.react(reaction));

function stop() {
  game?.destroy();
  game = undefined;
  chosen.value = undefined;
  failed.value = null;
  labels.value = [];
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
let hide: (() => void) | undefined;
onBeforeUnmount(() => hide?.());
// The stage comes and goes with the window's width, and the game with it
watch(stage, element => {
  stop();
  hide?.();
  hide = element === null ? undefined : showBuilding();
  if (element !== null) void start(element);
});
watch(view, now => game?.show(now));
watch(
  () => floor.value?.id,
  () => {
    hovered.value = undefined;
    pointed.value = undefined;
    chosen.value = next;
    next = undefined;
    clear();
  }
);
watch(
  () => themeName(theme.style, theme.mode),
  name => game?.setTheme(name)
);
</script>

<template>
  <p v-if="!isWide" class="note tone-warn narrow">
    The building needs a screen at least 1024 pixels wide. Every page in the menu works here.
  </p>
  <div v-else-if="building" class="office" :class="room">
    <ElevatorPanel :building="building" :here="floor?.id" :hovered="hovered" @go="go" @hover="hovered = $event" />
    <div class="middle">
      <div ref="stage" class="stage" :aria-label="floor ? floor.name : 'The whole building'" role="img" />
      <FloorLabels
        v-model:hovered="hovered"
        :building="building"
        :floor="floor"
        :places="labels"
        :pointed="pointed"
        :opened="opened?.kind === 'person' ? opened.id : undefined"
        :hung="hung"
        :passing="passing"
        :bubbles="bubbles"
        @go="go"
        @read="chosen = { kind: 'message', id: $event }"
        @wheel.prevent="passWheel"
      />
      <p v-if="failed" class="hud note tone-danger failed" role="alert">{{ failed }}</p>
      <footer class="hud hints muted">
        <span><MousePointerClick aria-hidden="true" />{{ floor ? 'Click a person or an object' : 'Click a floor' }}</span>
        <span><Move aria-hidden="true" />Drag to look around</span>
        <span><Mouse aria-hidden="true" />{{ floor ? 'Wheel: next floor, with Ctrl: zoom' : 'Ctrl + wheel: zoom' }}</span>
      </footer>
      <OpenPanel v-if="opened && floor" :key="`${opened.kind} ${opened.id}`" :opened="opened" :building="building" :away="away" :person="someone?.person" :archived="archived" :project="opened.kind === 'person' ? someone?.project : floor.project" :left="onRight" @goto="goTo" @close="chosen = undefined" />
    </div>
    <FloorPanel :building="building" :floor="floor" :opened="opened" :note="unread" :undeliverable="undeliverable" :proposals="proposals" :facts="facts" :delivered="delivered" :stopped="stopped" @open="chosen = $event" @goto="goTo" @point="pointed = $event" />
  </div>
  <div v-else class="page">
    <ErrorNote :error="snapshot.error.value" />
  </div>
</template>

<style scoped>
.office { display: grid; grid-template-columns: 210px minmax(0, 1fr) 270px; height: calc(100vh - 45px); overflow: hidden; }
.office.fullscreen { height: 100vh; }
/* Too narrow for three columns: the people go below the drawing, which needs some 640 pixels */
@media (max-width: 1279px) {
  .office { grid-template: minmax(0, 1fr) min(210px, 30%) / 190px minmax(0, 1fr); }
  .office > :first-child { grid-row: 1 / -1; }
}
.middle { position: relative; min-width: 0; overflow: hidden; }
.stage { position: absolute; inset: 0; }
.stage :deep(canvas) { display: block; image-rendering: pixelated; }
.hud { position: absolute; z-index: 2; }
.failed { top: var(--space-3); left: var(--space-3); right: var(--space-3); }
.hints { bottom: var(--space-2); left: var(--space-3); display: flex; flex-wrap: wrap; gap: 2px var(--space-4); font-size: 12px; pointer-events: none; }
.hints span { display: inline-flex; gap: 6px; align-items: center; }
.hints svg { width: 14px; height: 14px; }
.narrow { margin: var(--space-4); }
</style>

<script setup lang="ts">
/**
 * The office building (design/GAME.md): the elevator, the floor or the whole
 * building drawn by the game, and who is there. The address says which floor:
 * `/office?floor=penthouse`.
 */
import type { WebSearch } from '@ai-office/contract';
import { MousePointerClick, Move, Mouse, Users, X } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, may } from '@/api/client';
import { live, onEvent, recentEvents } from '@/api/live';
import { useInbox, useLessonProposals, useNotesOf, usePendingStaff, usePositions, useSnapshot, useStatus, useTasks, useTasksOf, useUsages } from '@/api/queries';
import { useBackends, usePlaybooks, useWebSearch } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { subjectOf } from '@/lib/chat';
import { workerLook } from '@/lib/states';
import { remember, remembered } from '@/lib/storage';
import { theme } from '@/lib/theme';
import { useAway } from '@/office/away';
import { useBin } from '@/office/bin';
import { Breaks, takesAir, isBare, meets, passerOf, reactionTo, type Reaction } from '@/office/behaviour';
import { toolIcon, useBubbles } from '@/office/bubbles';
import ElevatorPanel from '@/office/ElevatorPanel.vue';
import FloorPanel from '@/office/FloorPanel.vue';
import type { LabelPlace, OfficeGame, View } from '@/office/game';
import { buildingOf, floorById, goesTo, nextFloor, personById, projectName, projectsOf, workOf, type RoomKind } from '@/office/model';
import { leaveFullscreen, room, shell, showBuilding } from '@/office/view-options';
import { themeName } from '@/office/palette';
import OpenPanel from '@/office/panels/OpenPanel.vue';
import { readSeats, writeSeats } from '@/office/seats';
import { archivedOf, benchesOf, bindersOf, booksOf, cratesOf, drawersOf, metersOf, racksOf, signOf, type Signs } from '@/office/signs';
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

/** Who is on a break: idle for a while, so it changes by the clock too. */
const breaks = new Breaks();
const resting = ref<ReadonlySet<string>>(new Set());
/** Those of them who take it on the roof. */
const outside = ref<ReadonlySet<string>>(new Set());
const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every(id => b.has(id));
function rest() {
  const office = snapshot.data.value;
  if (office === undefined) return;
  const now = breaks.update(office, Date.now(), live.known ? recentEvents.value : undefined);
  // The same ones: nothing to draw again
  if (!same(now, resting.value)) resting.value = now;
  const out = new Set([...now].filter(id => takesAir(id, new Date())));
  if (!same(out, outside.value)) outside.value = out;
}
watch([() => snapshot.data.value, () => live.known], rest, { immediate: true, flush: 'sync' });
let clock: ReturnType<typeof setInterval> | undefined;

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
const { fresh: undeliverable } = useBin(() => floor.value?.kind === 'lobby');
/** For the meters: asked for only where they hang. */
const metered = computed(() => (floor.value?.kind === 'accounting' ? projectsOf(building.value!) : []));
/** And for the sign of a project's floor. */
const here = computed(() => floor.value?.project);
const usages = useUsages(() => (here.value === undefined ? metered.value.map(p => p.id) : [here.value.id]));
const meters = computed(() => metersOf(metered.value, usages.value));
/** Likewise, for the benches. */
const tested = computed(() => (floor.value?.kind === 'lab' ? projectsOf(building.value!) : []));
const { tasks: boards, errors: unreadable } = useTasksOf(() => tested.value.map(p => p.id));
const benches = computed(() => benchesOf(tested.value, boards.value, unreadable.value));
/** Likewise, for the shelves; the playbooks take the `admin` scope. */
const inLibrary = computed(() => floor.value?.kind === 'library');
const playbooks = usePlaybooks(() => inLibrary.value && may('admin'));
const books = computed(() => (inLibrary.value ? booksOf(playbooks.data.value ?? []) : []));
const noted = computed(() => (inLibrary.value ? projectsOf(building.value!) : []));
const { notes, errors: notesErrors } = useNotesOf(() => noted.value.map(p => p.id));
const binders = computed(() => bindersOf(noted.value, notes.value, notesErrors.value));
const drafts = useLessonProposals(inLibrary);
const proposals = computed(() => (inLibrary.value ? (drafts.data.value?.length ?? 0) : 0));
/** Asked for only where they are filed, which takes the `admin` scope. */
const positions = usePositions(() => floor.value?.kind === 'hr');
const drawers = computed(() =>
  floor.value?.kind === 'hr' ? drawersOf(positions.data.value?.values() ?? [], building.value!.people) : []
);
/** They have no floor any more. */
const archived = computed(() => archivedOf(snapshot.data.value?.projects ?? []));
const crates = computed(() => (floor.value?.kind === 'archive' ? cratesOf(archived.value) : []));
/** Both take the `admin` scope, as the floor does. */
const inEngine = computed(() => floor.value?.kind === 'engine');
const backends = useBackends(inEngine);
const webSearch = useWebSearch(inEngine);
/** A service without its key finds nothing either. */
const canSearch = ({ service, key_source }: WebSearch) => service !== null && key_source !== 'none';
const racks = computed(() => (inEngine.value ? racksOf(backends.data.value ?? [], status.data.value) : []));
/** The floors whose things show something of the office. */
const SHOWS: readonly RoomKind[] = ['project', 'lobby', 'penthouse', 'accounting', 'hr', 'archive', 'engine', 'lab', 'library'];
const signs = computed<Signs | undefined>(() => {
  const kind = floor.value?.kind;
  if (building.value === undefined || kind === undefined || !SHOWS.includes(kind)) return undefined;
  return {
    tray: building.value.waiting.length,
    thinking: floor.value?.people.some(p => p.role === 'ceo' && p.status === 'working') === true,
    note: unread.value,
    undeliverable: undeliverable.value,
    plaques: building.value.floors.filter(f => f.project?.status === 'completed').length,
    meters: meters.value,
    ...(here.value === undefined ? {} : { sign: signOf(here.value, usages.value.get(here.value.id)) }),
    drawers: drawers.value,
    crates: crates.value,
    racks: racks.value,
    benches: benches.value,
    playbooks: books.value,
    notes: binders.value,
    proposals: proposals.value,
    unready: inEngine.value && webSearch.data.value !== undefined && !canSearch(webSearch.data.value),
    requests: building.value.waiting.filter(w => w.kind === 'staff').length,
  };
});
/** The lobby's lights go out when the daemon is gone, and nobody works in a penthouse the token doesn't show. */
const dark = computed(() =>
  floor.value?.kind === 'lobby' ? live.status === 'offline' : floor.value?.kind === 'penthouse' && floor.value.people.length === 0
);
/** Each kind of floor that can be visited has its map. */
const MAPS = { project: 'project', lounge: 'lounge', lobby: 'lobby', penthouse: 'penthouse', accounting: 'accounting', hr: 'hr', archive: 'archive', engine: 'engine', lab: 'lab', library: 'library', roof: 'roof' } as const;
const mapFor = (kind: RoomKind) => (kind in MAPS ? MAPS[kind as keyof typeof MAPS] : 'lobby');

const storeys = computed(() => building.value?.floors.map(storeyOf) ?? []);
const view = computed<View>(() =>
  floor.value === undefined
    ? { kind: 'building', storeys: storeys.value, marked: hovered.value }
    : {
        kind: 'floor',
        id: floor.value.id,
        map: mapFor(floor.value.kind),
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
function onKey(event: KeyboardEvent) {
  if (!isWide.value || event.ctrlKey || event.metaKey || event.altKey) return;
  // A dialog that asks something has the keys
  if (document.querySelector('.overlay') !== null) return;
  const target = event.target instanceof Element ? event.target : null;
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    // In what is open, or in a long list of people, these keys scroll it
    if (target !== null && target.closest('.opened') !== null) return;
    const list = target?.closest('.side') ?? null;
    if (list !== null && list.scrollHeight > list.clientHeight) return;
    step(event.key === 'PageUp');
  } else if (event.key === 'Escape' && shell.menu) shell.menu = false;
  else if (event.key === 'Escape' && floor.value === undefined && room.value === 'fullscreen') void leaveFullscreen();
  else if (event.key === 'Escape' && floor.value !== undefined) {
    // One step at a time: out of a text being written, out of the panel, out of the floor
    if (target instanceof HTMLElement && target.matches('.opened :is(input, textarea)')) {
      target.closest<HTMLElement>('.opened > .content')?.focus();
    } else if (opened.value !== undefined) chosen.value = undefined;
    else go(undefined);
  } else return;
  event.preventDefault();
}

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

const bubbles = useBubbles();
/** Who walks through the lobby, by id, and what their label says. */
const passing = ref<ReadonlyMap<string, { name: string; what: string }>>(new Map());
/** What happens shows on the floor it happens on. Nothing waits for a page that isn't looked at. */
const unhear = onEvent(event => {
  if (document.hidden || floor.value === undefined) return;
  const passer = floor.value.kind === 'lobby' ? passerOf(event) : undefined;
  if (passer !== undefined) {
    const project = snapshot.data.value?.projects.find(p => p.id === event.project_id);
    const parts = [passer.position, project && projectName(project)].filter(Boolean).join(', ');
    const what = passer.way === 'in' ? parts || 'hired' : `leaves ${parts}`.trim();
    passing.value = new Map(passing.value).set(passer.who, { name: passer.name, what });
    game?.react(passer);
    return;
  }
  const reaction = reactionTo(event, new Set(floor.value.people.map(p => p.id)));
  if (reaction === undefined) return;
  if (reaction.kind === 'tool') bubbles.show(reaction.who, reaction);
  else void react(reaction);
});
async function react(reaction: Exclude<Reaction, { kind: 'tool' }>) {
  if (reaction.kind === 'visit' && reaction.message !== undefined && isBare(reaction.text)) {
    // Its own first words then; the subject does when they can't be had
    const words = await api.getMessagesById(reaction.message).then(m => subjectOf(m.markdown.replace(/[*`#>]/g, '')), () => '');
    if (words !== '') reaction = { ...reaction, text: words };
  }
  game?.react(reaction);
}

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
  clock = setInterval(rest, 5000);
  wide.addEventListener('change', onWide);
  motion.addEventListener('change', onMotion);
  // Before the page's dialogs, which are gone once they have had it
  window.addEventListener('keydown', onKey, { capture: true });
});
onBeforeUnmount(() => {
  clearInterval(clock);
  unhear();
  wide.removeEventListener('change', onWide);
  motion.removeEventListener('change', onMotion);
  window.removeEventListener('keydown', onKey, { capture: true });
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
    passing.value = new Map();
    bubbles.clear();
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
const passers = computed(() =>
  labels.value.flatMap(({ id, x, y }) => {
    const passer = passing.value.get(id);
    return passer === undefined ? [] : [{ id, ...passer, style: { left: `${x}px`, top: `${y}px` } }];
  })
);
/** The name of what hangs on the wall, over the one pointed at. */
const plates = computed(() =>
  labels.value.flatMap(({ id, x, y }) => {
    const hung = id === pointed.value ? [...meters.value, ...drawers.value, ...crates.value, ...racks.value, ...benches.value, ...books.value, ...binders.value].find(h => h.opens === id) : undefined;
    return hung === undefined ? [] : [{ ...hung, style: { left: `${x}px`, top: `${y}px` } }];
  })
);
/** Names over the one pointed at and the one who is open, and what people say and do. */
const named = computed(() =>
  labels.value.flatMap(({ id, x, y }) => {
    const person = floor.value?.people.find(p => p.id === id);
    const shown = id === pointed.value || (opened.value?.kind === 'person' && opened.value.id === id);
    const bubble = bubbles.bubbles.value.get(id);
    return person === undefined || (!shown && bubble === undefined)
      ? []
      : [{ person, shown, bubble, style: { left: `${x}px`, top: `${y}px` } }];
  })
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
      <!-- For the mouse: the elevator has the same floors as buttons -->
      <div class="labels" aria-hidden="true" @wheel.prevent="passWheel">
        <div
          v-for="{ floor: f, style } in labelled"
          :key="f.id"
          class="tag"
          :class="[f.access, { hovered: f.id === hovered }]"
          :style="style"
          @click="goesTo(f) && go(f.id)"
          @pointerenter="hovered = f.id"
          @pointerleave="hovered = undefined"
        >
          <span class="no">{{ f.no }}</span>
          <b>{{ f.name }}</b>
          <span v-if="f.access === 'locked'" class="muted">admin</span>
          <template v-else>
            <span v-if="f.people.length" class="muted count-of"><Users />{{ f.people.length }}</span>
            <span v-if="f.waiting.length" class="badge tone-highlight">{{ f.waiting.length }} for you</span>
          </template>
        </div>
        <div v-for="{ person, shown, bubble, style } in named" :key="person.id" class="over" :style="style">
          <div v-if="bubble?.kind === 'say' && bubble.message" class="say reads" @click="chosen = { kind: 'message', id: bubble.message }" @pointerenter="bubbles.hold(person.id)" @pointerleave="bubbles.release(person.id)">{{ bubble.text }}</div>
          <div v-else-if="bubble?.kind === 'say'" class="say">{{ bubble.text }}</div>
          <div v-else-if="bubble" class="tool" :class="{ 'tone-danger': !bubble.ok }">
            <component :is="toolIcon(bubble.tool)" /><X v-if="!bubble.ok" />
          </div>
          <div v-if="shown" class="tag name">
            <b>{{ person.role === 'ceo' ? 'CEO' : person.name }}</b>
            <span class="muted">{{ workerLook(person.status).label }}</span>
          </div>
        </div>
        <div v-for="{ id, name, what, style } in passers" :key="id" class="over" :style="style">
          <div class="tag name"><b>{{ name }}</b><span class="muted">{{ what }}</span></div>
        </div>
        <div v-for="{ opens, name, style } in plates" :key="opens" class="over" :style="style">
          <div class="tag name"><b>{{ name }}</b></div>
        </div>
      </div>
      <p v-if="failed" class="hud note tone-danger failed" role="alert">{{ failed }}</p>
      <footer class="hud hints muted">
        <span><MousePointerClick aria-hidden="true" />{{ floor ? 'Click a person or an object' : 'Click a floor' }}</span>
        <span><Move aria-hidden="true" />Drag to look around</span>
        <span><Mouse aria-hidden="true" />{{ floor ? 'Wheel: next floor, with Ctrl: zoom' : 'Ctrl + wheel: zoom' }}</span>
      </footer>
      <OpenPanel v-if="opened && floor" :key="`${opened.kind} ${opened.id}`" :opened="opened" :building="building" :away="away" :person="someone?.person" :archived="archived" :project="opened.kind === 'person' ? someone?.project : floor.project" :left="onRight" @goto="goTo" @close="chosen = undefined" />
    </div>
    <FloorPanel :building="building" :floor="floor" :opened="opened" :note="unread" :undeliverable="undeliverable" :proposals="proposals" @open="chosen = $event" @goto="goTo" @point="pointed = $event" />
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
.labels { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.tag {
  position: absolute; transform: translateY(-50%); display: flex; align-items: center; gap: 6px; white-space: nowrap;
  padding: 1px 8px 1px 3px; font-size: 12px; line-height: 18px; pointer-events: auto;
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
}
.tag.open { cursor: pointer; }
.tag.hovered { border-color: var(--accent-fg); }
.tag b { max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
.tag .no {
  min-width: 24px; font: 700 11px/16px var(--font-mono); text-align: center; color: var(--text-muted);
  border: 1px solid var(--border-strong); border-radius: var(--radius-badge);
}
.tag .badge { padding: 0 5px; font-size: 9px; }
.count-of { display: inline-flex; align-items: center; gap: 3px; }
.count-of svg { width: 11px; height: 11px; }
.over { position: absolute; transform: translate(-50%, -100%); display: grid; justify-items: center; gap: 3px; pointer-events: none; }
.tag.name { position: static; transform: none; padding: 1px 8px; pointer-events: none; }
.say, .tool { background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--radius); }
.say {
  max-width: 200px; padding: 4px 8px; font-size: 12px; line-height: 16px; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;
}
.say.reads { pointer-events: auto; cursor: pointer; }
.say.reads:hover { border-color: var(--accent-fg); }
.tool { display: flex; gap: 2px; padding: 3px; }
.tool.tone-danger { color: var(--c-fg); border-color: var(--c-fg); }
.tool svg { width: 14px; height: 14px; }
.failed { top: var(--space-3); left: var(--space-3); right: var(--space-3); }
.hints { bottom: var(--space-2); left: var(--space-3); display: flex; flex-wrap: wrap; gap: 2px var(--space-4); font-size: 12px; pointer-events: none; }
.hints span { display: inline-flex; gap: 6px; align-items: center; }
.hints svg { width: 14px; height: 14px; }
.narrow { margin: var(--space-4); }
</style>

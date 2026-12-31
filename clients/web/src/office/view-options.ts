/**
 * How much of the screen the building gets: beside the app's menu (normal),
 * with the menu folded away (theatre), or all of it (fullscreen). The first
 * two are remembered per browser; a page can't open in fullscreen by itself.
 */
import { computed, reactive, ref } from 'vue';
import { remember, remembered } from '@/lib/storage';

export type Room = 'normal' | 'theatre' | 'fullscreen';

const KEY = 'aio.office.view';
const LESS_KEY = 'aio.office.draw-less';
const savedLess = remembered(LESS_KEY);
let lessChoice: boolean | undefined = savedLess === 'on' ? true : savedLess === 'off' ? false : undefined;
const motion = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : undefined;
/** Fewer frames and no movement for show. As the system asks for less motion, until the user chooses. */
export const drawLess = ref(lessChoice ?? motion?.matches ?? false);
motion?.addEventListener('change', () => {
  if (lessChoice === undefined) drawLess.value = motion.matches;
});
/** An explicit choice takes precedence over the system preference. */
export function setDrawLess(on: boolean): void {
  lessChoice = on;
  drawLess.value = on;
  remember(LESS_KEY, on ? 'on' : 'off');
}

const state = reactive({
  /** Whether the building is on screen: elsewhere the app looks as always. */
  shown: false,
  theatre: remembered(KEY) === 'theatre',
  fullscreen: false,
  /** Whether the app's menu is open, where it is folded away. */
  menu: false,
});

export const shell = state;
export const room = computed<Room>(() =>
  !state.shown ? 'normal' : state.fullscreen ? 'fullscreen' : state.theatre ? 'theatre' : 'normal'
);
/** Not every browser has it, nor every frame may. */
export const hasFullscreen = (): boolean => document.fullscreenEnabled === true;

/** Not in TypeScript's own types: only some browsers have it, and only on https or localhost. */
type Keyboard = { lock?: (keys: string[]) => Promise<void>; unlock?: () => void };
const keyboard = () => (navigator as Navigator & { keyboard?: Keyboard }).keyboard;

async function leave() {
  if (document.fullscreenElement === null || document.fullscreenElement === undefined) return;
  await document.exitFullscreen().catch(() => undefined);
}

export async function setRoom(to: Room): Promise<void> {
  state.menu = false;
  if (to !== 'fullscreen') {
    state.theatre = to === 'theatre';
    remember(KEY, state.theatre ? 'theatre' : null);
    return leave();
  }
  try {
    // The whole page, as its dialogs are not in the building
    await document.documentElement.requestFullscreen();
    // Where the browser lets us, Esc closes what is open first
    await keyboard()?.lock?.(['Escape']);
  } catch {
    // The browser would not: all stays as it is
  }
}

/** Back from fullscreen to the view before it. */
export const leaveFullscreen = (): Promise<void> => leave();

function changed() {
  state.fullscreen = document.fullscreenElement === document.documentElement;
  if (!state.fullscreen) keyboard()?.unlock?.();
}

/** While the building is on screen; what it returns ends that. */
export function showBuilding(): () => void {
  state.shown = true;
  changed();
  document.addEventListener('fullscreenchange', changed);
  return () => {
    document.removeEventListener('fullscreenchange', changed);
    state.shown = false;
    state.fullscreen = false;
    state.menu = false;
    keyboard()?.unlock?.();
    void leave();
  };
}

/**
 * The theme: a style (Cyber or Retro) and a mode (light or dark), set on
 * <html> as `data-style` and `data-mode` (design/DESIGN.md). The mode follows
 * the system until the user picks one, or the time of day. Both are remembered
 * per browser.
 */
import { reactive, readonly } from 'vue';
import { remember, remembered } from './storage';

export type Style = 'cyber' | 'retro';
export type Mode = 'light' | 'dark';
/** What the user can pick; `cycle` is light by day and dark by night. */
export type Choice = Mode | 'cycle';

const STYLE = 'aio.style';
const MODE = 'aio.mode';

const system = window.matchMedia('(prefers-color-scheme: light)');
const systemMode = (): Mode => (system.matches ? 'light' : 'dark');

/** Day is from 7:00 to 19:00 on the user's clock; index.html has the same hours. */
const DAY = { from: 7, to: 19 };
export const modeAt = (now: Date): Mode => (now.getHours() >= DAY.from && now.getHours() < DAY.to ? 'light' : 'dark');

/** When the mode changes next, by the clock. */
export function nextChange(now: Date): Date {
  const next = new Date(now);
  next.setHours(modeAt(now) === 'light' ? DAY.to : DAY.from, 0, 0, 0);
  // In the evening: tomorrow morning
  if (next <= now) next.setDate(next.getDate() + 1);
  return next;
}

const saved = remembered(MODE);
const state = reactive({
  style: (remembered(STYLE) === 'retro' ? 'retro' : 'cyber') as Style,
  /** The mode the user chose; `undefined` follows the system. */
  chosen: (saved === 'light' || saved === 'dark' || saved === 'cycle' ? saved : undefined) as
    | Choice
    | undefined,
  mode: systemMode(),
});

/** A timer stands still while the computer sleeps, so look at the clock at least this often. */
const LOOK = 60_000;
let timer: ReturnType<typeof setTimeout> | undefined;

function apply() {
  clearTimeout(timer);
  if (state.chosen === 'cycle') {
    const now = new Date();
    state.mode = modeAt(now);
    timer = setTimeout(apply, Math.min(LOOK, nextChange(now).getTime() - now.getTime()));
  } else state.mode = state.chosen ?? systemMode();
  const html = document.documentElement;
  html.dataset['style'] = state.style;
  html.dataset['mode'] = state.mode;
}

system.addEventListener('change', apply);
// In the background timers are slow
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) apply();
});
apply();

export const theme = readonly(state);

export function setStyle(style: Style): void {
  state.style = style;
  remember(STYLE, style);
  apply();
}

/** `undefined` to follow the system again. */
export function setMode(mode: Choice | undefined): void {
  state.chosen = mode;
  remember(MODE, mode ?? null);
  apply();
}

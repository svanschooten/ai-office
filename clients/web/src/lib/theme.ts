/**
 * The theme: a style (Cyber or Retro) and a mode (light or dark), set on
 * <html> as `data-style` and `data-mode` (design/DESIGN.md). The mode follows
 * the system until the user picks one. Both are remembered per browser.
 */
import { reactive, readonly } from 'vue';

export type Style = 'cyber' | 'retro';
export type Mode = 'light' | 'dark';

const STYLE = 'aio.style';
const MODE = 'aio.mode';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Remembered for this page only
  }
}

const system = window.matchMedia('(prefers-color-scheme: light)');
const systemMode = (): Mode => (system.matches ? 'light' : 'dark');

const saved = read(MODE);
const state = reactive({
  style: (read(STYLE) === 'retro' ? 'retro' : 'cyber') as Style,
  /** The mode the user chose; `undefined` follows the system. */
  chosen: (saved === 'light' || saved === 'dark' ? saved : undefined) as
    | Mode
    | undefined,
  mode: systemMode(),
});

function apply() {
  state.mode = state.chosen ?? systemMode();
  const html = document.documentElement;
  html.dataset['style'] = state.style;
  html.dataset['mode'] = state.mode;
}

system.addEventListener('change', apply);
apply();

export const theme = readonly(state);

export function setStyle(style: Style): void {
  state.style = style;
  write(STYLE, style);
  apply();
}

/** `undefined` to follow the system again. */
export function setMode(mode: Mode | undefined): void {
  state.chosen = mode;
  write(MODE, mode ?? null);
  apply();
}

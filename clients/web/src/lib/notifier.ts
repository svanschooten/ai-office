/**
 * Telling the user something while they look elsewhere: a popup of the
 * browser, a sound, and the number that waits in the title of the tab.
 */
import { ref } from 'vue';

const NAME = 'AI.Office';

/** Whether this browser shows popups for this page, or why it doesn't. */
export type PopupState = 'granted' | 'ask' | 'denied' | 'insecure' | 'unsupported' | 'phone';

function readState(): PopupState {
  // First: without a secure address some browsers have it and refuse it
  if (!window.isSecureContext) return 'insecure';
  if (!('Notification' in window)) return 'unsupported';
  // They say that they may, and refuse each popup; Firefox does show them
  if (/Android(?!.*Firefox)/i.test(navigator.userAgent)) return 'phone';
  return Notification.permission === 'default' ? 'ask' : Notification.permission;
}

const state = ref<PopupState>(readState());
export const popupState = state;

/** The user can change it in the browser's own settings. */
export function readPopupState(): void {
  state.value = readState();
}

/** Ask the browser's question; it only shows after a click. */
export async function allowPopups(): Promise<void> {
  if (readState() === 'ask') await Notification.requestPermission();
  readPopupState();
}

export const POPUP_REASONS: Record<Exclude<PopupState, 'granted'>, string> = {
  ask: 'You have not allowed popups in this browser yet.',
  denied:
    'This browser blocks popups of this page. Allow notifications for it in the settings of the browser, usually with the icon beside the address.',
  insecure:
    'Browsers show popups only for a page on this computer (localhost) or on https. This address is neither. A sound and the title of the tab work here.',
  unsupported: 'This browser has no popups for pages.',
  phone:
    'This browser shows no popups for a page on a phone. While the office is open here, a sound and the title of the tab work. To be told on this phone, turn that on below.',
};

export type Told = { ok: true; how: string } | { ok: false; why: string };

/** How long the browser gets to say whether it shows a popup. */
const SHOWN_WITHIN_MS = 3000;

export function showPopup(
  text: string,
  { silent, tag, onClick }: { silent: boolean; tag?: string | undefined; onClick?: (() => void) | undefined }
): Promise<Told> {
  const now = readState();
  state.value = now;
  if (now !== 'granted') return Promise.resolve({ ok: false, why: POPUP_REASONS[now] });
  return new Promise(resolve => {
    try {
      const popup = new Notification(NAME, {
        body: text,
        icon: `${import.meta.env.BASE_URL}favicon.svg`,
        silent,
        ...(tag === undefined ? {} : { tag }),
      });
      const timer = setTimeout(
        () => resolve({ ok: true, how: 'Sent, but the browser did not say whether it shows.' }),
        SHOWN_WITHIN_MS
      );
      const end = (told: Told) => {
        clearTimeout(timer);
        resolve(told);
      };
      popup.onshow = () => end({ ok: true, how: 'Sent as a popup of your computer.' });
      popup.onerror = () => end({ ok: false, why: 'The browser could not show it.' });
      popup.onclick = () => {
        window.focus();
        popup.close();
        onClick?.();
      };
    } catch {
      // Most browsers on a phone have it, and refuse
      resolve({ ok: false, why: 'This browser does not let a page show popups. Most on a phone do not.' });
    }
  });
}

let audio: AudioContext | undefined;

/** How long the browser gets to start the sound: without a click it waits for one. */
const SOUND_WITHIN_MS = 500;

async function readyAudio(): Promise<AudioContext | undefined> {
  if (!('AudioContext' in window)) return undefined;
  audio ??= new AudioContext();
  if (audio.state !== 'running') {
    await Promise.race([
      audio.resume().catch(() => undefined),
      new Promise(resolve => setTimeout(resolve, SOUND_WITHIN_MS)),
    ]);
  }
  return audio.state === 'running' ? audio : undefined;
}

/** Browsers let a page make a sound only once it was clicked or typed in. */
export function allowSoundOnUse(): () => void {
  const stop = () => {
    removeEventListener('pointerdown', ready);
    removeEventListener('keydown', ready);
  };
  const ready = () => {
    stop();
    void readyAudio();
  };
  addEventListener('pointerdown', ready);
  addEventListener('keydown', ready);
  return stop;
}

/** Two short tones. */
export async function playSound(): Promise<Told> {
  const context = await readyAudio().catch(() => undefined);
  if (context === undefined) {
    return { ok: false, why: 'The browser allows a sound only after you clicked something on this page.' };
  }
  [660, 880].forEach((frequency, i) => {
    const at = context.currentTime + i * 0.14;
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.15, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
    tone.connect(volume).connect(context.destination);
    tone.start(at);
    tone.stop(at + 0.32);
  });
  return { ok: true, how: 'Played in this tab.' };
}

/** A popup and a sound for the same news: one sound, never two. */
export async function tell(
  text: string,
  ways: { popup: boolean; sound: boolean },
  options: { tag?: string | undefined; onClick?: (() => void) | undefined } = {}
): Promise<void> {
  const played = ways.sound && (await playSound()).ok;
  // Where the page may not make a sound, the popup's own does
  if (ways.popup) await showPopup(text, { ...options, silent: !ways.sound || played });
}

let waiting = 0;
let testing: ReturnType<typeof setTimeout> | undefined;

function writeTitle(count: number): void {
  document.title = count === 0 ? NAME : `(${count}) ${NAME}`;
}

/** How many wait, in the title of the tab. */
export function setTitle(count: number): void {
  waiting = count;
  if (testing === undefined) writeTitle(count);
}

const TITLE_MS = 4000;

export function testTitle(): Told {
  clearTimeout(testing);
  writeTitle(3);
  testing = setTimeout(() => {
    testing = undefined;
    writeTitle(waiting);
  }, TITLE_MS);
  return { ok: true, how: 'Look at the title of this tab: it says (3) for a moment.' };
}

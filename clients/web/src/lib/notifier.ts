/**
 * Telling the user something while they look elsewhere: a popup of the
 * browser, a sound, and the number that waits in the title of the tab.
 */
import type { Notifications } from '@svanschooten/ai-office-contract';
import { ref } from 'vue';
import { pushState } from './push';

const NAME = 'AI.Office';

/** Whether this browser shows popups for this page, or why it doesn't. */
export type PopupState = 'granted' | 'ask' | 'denied' | 'insecure' | 'unsupported';

function readState(): PopupState {
  // First: without a secure address some browsers have it and refuse it
  if (!window.isSecureContext) return 'insecure';
  if (!('Notification' in window)) return 'unsupported';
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

const POPUP_REASONS: Record<Exclude<PopupState, 'granted'>, string> = {
  ask: 'You have not allowed popups in this browser yet.',
  denied:
    'This browser blocks popups of this page. Allow notifications for it: in a browser usually with the icon beside the address, for an app on a phone in the settings of the phone, under Apps.',
  insecure:
    'Browsers show popups only for a page on this computer (localhost) or on https. This address is neither. A sound and the title of the tab work here.',
  unsupported: 'This browser has no popups for pages. A sound and the title of the tab work here.',
};

/** Why not, for this browser. */
export const popupReason = (why: Exclude<PopupState, 'granted'>): string =>
  why === 'unsupported' && pushState() === 'install'
    ? 'On an iPhone or iPad, popups need the office on your home screen: Share, then Add to Home Screen. Open it from there.'
    : POPUP_REASONS[why];

const NO_WORKER =
  "This browser shows popups only through the office's service worker, and none runs on this page. Close the page or app and open it again. A private window may have none.";

export const CHOICES = ['all', 'popup', 'sound', 'none'] as const;
/** How you are told of a kind; `all` is a popup and a sound. */
export type Choice = (typeof CHOICES)[number];
export type Kind = keyof Notifications['kinds'];

export const popsUp = (choice: Choice) => choice === 'all' || choice === 'popup';
export const sounds = (choice: Choice) => choice === 'all' || choice === 'sound';

/** An office from before 0.9.0 says switches only: one that is on follows its ways. */
export function choicesOf({ choices, kinds, ways }: Notifications): Record<Kind, Choice> {
  if ((choices as Notifications['choices'] | undefined) !== undefined) return choices;
  const on: Choice = ways.popup ? (ways.sound ? 'all' : 'popup') : ways.sound ? 'sound' : 'none';
  return Object.fromEntries(Object.entries(kinds).map(([kind, is]) => [kind, is ? on : 'none'])) as Record<Kind, Choice>;
}

export type Told = { ok: true; how: string } | { ok: false; why: string };

export interface PopupOptions {
  tag?: string | undefined;
  /** What a tap opens when the worker shows it; `onClick` does that otherwise. */
  projectId?: string | undefined;
  onClick?: (() => void) | undefined;
}

/** How long the browser gets to say whether it shows a popup. */
const SHOWN_WITHIN_MS = 3000;

export function showPopup(
  text: string,
  { silent, tag, projectId, onClick }: PopupOptions & { silent: boolean }
): Promise<Told> {
  const now = readState();
  state.value = now;
  if (now !== 'granted') return Promise.resolve({ ok: false, why: popupReason(now) });
  const options = { body: text, silent, ...(tag === undefined ? {} : { tag }) };
  let popup: Notification;
  try {
    popup = new Notification(NAME, { ...options, icon: `${import.meta.env.BASE_URL}favicon.svg` });
  } catch {
    // Chrome on Android, and others on a phone, refuse a page
    return showByWorker({ ...options, data: { projectId } });
  }
  return new Promise(resolve => {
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
  });
}

/** Through the service worker: a tap goes to its `notificationclick` (`public/sw.js`). */
async function showByWorker(options: NotificationOptions): Promise<Told> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (!registration?.active) return { ok: false, why: NO_WORKER };
    // PNG: a phone shows no SVG here
    await registration.showNotification(NAME, {
      ...options,
      icon: `${import.meta.env.BASE_URL}icons/app-192.png`,
      badge: `${import.meta.env.BASE_URL}icons/badge-96.png`,
    });
    return {
      ok: true,
      how: 'Sent as a notification of this device. Not seen? Look at Do not disturb, and at the notification settings of the device for the browser or the app.',
    };
  } catch {
    return { ok: false, why: 'The browser refused to show it. Look whether notifications are allowed for the office in its settings.' };
  }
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

/** A popup and a sound for the same news: one sound, never two. What became of each that was asked. */
export async function tell(
  text: string,
  ways: { popup: boolean; sound: boolean },
  options: PopupOptions = {}
): Promise<{ popup?: Told; sound?: Told }> {
  const sound = ways.sound ? await playSound() : undefined;
  // Where the page may not make a sound, the popup's own does
  const popup = ways.popup
    ? await showPopup(text, { ...options, silent: !ways.sound || sound?.ok === true })
    : undefined;
  return { ...(popup && { popup }), ...(sound && { sound }) };
}

/** How many wait, in the title of the tab. */
export function setTitle(count: number): void {
  document.title = count === 0 ? NAME : `(${count}) ${NAME}`;
}

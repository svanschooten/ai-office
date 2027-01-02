/**
 * Notifications while the web UI is closed, as far as this browser goes: the
 * service worker (`public/sw.js`) and its subscription at the push service.
 * Whether the office tells it is for the office to say (`usePhone`).
 */
import type { ThisPhone } from '@svanschooten/ai-office-contract';
import { shallowRef } from 'vue';

/** Whether they can be turned on here, or why not. */
export type PushState = 'ready' | 'insecure' | 'install' | 'unsupported' | 'denied';

/** An iPhone or iPad; the iPad says that it is a Mac. */
const isApple = () =>
  /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Safari shows each push, also with a page that has the focus (`MUST_SHOW` in `public/sw.js`). */
export const showsEveryPush = () =>
  /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Android/.test(navigator.userAgent);

export const isPhone = () => /Android/.test(navigator.userAgent) || isApple();

export function pushState(): PushState {
  if (!window.isSecureContext) return 'insecure';
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
    return isApple() && !matchMedia('(display-mode: standalone)').matches ? 'install' : 'unsupported';
  }
  return Notification.permission === 'denied' ? 'denied' : 'ready';
}

export const PUSH_REASONS: Record<Exclude<PushState, 'ready'>, string> = {
  insecure:
    "Browsers allow this only for a page on https, or on the office's own computer (localhost), and this address is neither. Open the office at an https address, such as the one Tailscale Serve gives.",
  install: 'On an iPhone or iPad, first add the office to your home screen: Share, then Add to Home Screen. Open it from there and turn this on.',
  unsupported: 'This browser can not be told while the page is closed.',
  denied: 'This browser blocks notifications of the office. Allow them in its settings for this page, then open the page again.',
};

/** This browser's address at its push service, if it has one. */
export const subscription = shallowRef<PushSubscription | null>(null);

const SCRIPT = `${import.meta.env.BASE_URL}sw.js`;

/** Start the service worker; without it, everything but this works. */
export async function startWorker(): Promise<void> {
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register(SCRIPT, { updateViaCache: 'none' });
    subscription.value = (await registration.pushManager?.getSubscription()) ?? null;
  } catch {
    // Private windows of some browsers refuse it
  }
}

const bytes = (key: string) =>
  Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));

/** Ask the user, then the push service. Throws what to tell them. */
export async function subscribe(publicKey: () => Promise<string>): Promise<PushSubscription> {
  // First: a browser asks only right after a click
  if ((await Notification.requestPermission()) !== 'granted') throw new Error(PUSH_REASONS.denied);
  await navigator.serviceWorker.register(SCRIPT, { updateViaCache: 'none' });
  const { pushManager } = await navigator.serviceWorker.ready;
  const key = bytes(await publicKey());
  // One of before may be for another key, or an office that ended it
  await (await pushManager.getSubscription())?.unsubscribe();
  subscription.value = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return subscription.value;
}

/** Give up the address: whoever still has it reaches nothing. Never throws. */
export async function unsubscribe(): Promise<void> {
  const last = subscription.value;
  subscription.value = null;
  await last?.unsubscribe().catch(() => undefined);
}

/** Whether the office tells this browser: both have to know of it, by the same key. */
export function isTold(office: ThisPhone | undefined, here: PushSubscription | null): boolean {
  if (office?.phone === undefined || here === null) return false;
  const key = here.options.applicationServerKey;
  if (key === null) return true;
  const ours = bytes(office.publicKey);
  const theirs = new Uint8Array(key);
  return ours.length === theirs.length && ours.every((byte, i) => byte === theirs[i]);
}

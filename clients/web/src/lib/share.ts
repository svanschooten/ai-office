/**
 * What was shared with the office from Android's share menu (ADR-044), handed
 * over by the service worker. In this page's memory only: closing the page
 * loses it.
 */
import { reactive } from 'vue';

export const share = reactive<{ state: 'waiting' | 'here' | 'none'; files: File[] }>({ state: 'none', files: [] });

/** Counts up, so that an answer that comes after it was forgotten is dropped. */
let asking = 0;

const WAIT_MS = 5_000;

export function takeShare(): void {
  const mine = ++asking;
  const worker = navigator.serviceWorker?.controller;
  if (!worker) {
    Object.assign(share, { state: 'none', files: [] });
    return;
  }
  Object.assign(share, { state: 'waiting', files: [] });
  const channel = new MessageChannel();
  const done = (files: File[]) => {
    clearTimeout(timer);
    channel.port1.close();
    if (mine !== asking) return;
    Object.assign(share, { state: files.length > 0 ? 'here' : 'none', files });
  };
  const timer = setTimeout(() => done([]), WAIT_MS);
  channel.port1.onmessage = ({ data }: MessageEvent<{ files: File[] }>) => done(data.files);
  // Of the share that opened this page, and no other
  const id = new URLSearchParams(window.location.search).get('id');
  worker.postMessage({ type: 'take-share', id }, [channel.port2]);
}

export function forgetShare(): void {
  asking++;
  Object.assign(share, { state: 'none', files: [] });
}

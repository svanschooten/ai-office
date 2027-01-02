/** Watching what there is to tell, and telling what is new once for all open tabs. */
import type { Notifications } from '@svanschooten/ai-office-contract';
import { computed, onBeforeUnmount, watch, type ComputedRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useNotifications, usePhone } from '@/api/queries';
import { projectFloorId } from '@/office/model';
import { allowSoundOnUse, choicesOf, popsUp, readPopupState, setTitle, sounds, tell } from './notifier';
import { isTold, showsEveryPush, subscription } from './push';
import { remember, remembered } from './storage';

type Item = Notifications['items'][number];

/** How long to gather, so that what comes together is told together. */
const GATHER_MS = 1000;
/** Which tab told what, for the others: long enough for a slow one. */
const TOLD = 'aio.notified';
const TOLD_MS = 60_000;

/** Those that no other tab has told, from now on told by this one. */
export async function claim<T extends { id: string }>(news: readonly T[]): Promise<T[]> {
  const take = () => {
    const now = Date.now();
    let told: Record<string, number> = {};
    try {
      told = (JSON.parse(remembered(TOLD) ?? '{}') ?? {}) as Record<string, number>;
    } catch {
      // Not ours, or half written
    }
    const recent = Object.fromEntries(Object.entries(told).filter(([, at]) => now - at < TOLD_MS));
    const mine = news.filter(({ id }) => recent[id] === undefined);
    remember(TOLD, JSON.stringify({ ...recent, ...Object.fromEntries(mine.map(({ id }) => [id, now])) }));
    return mine;
  };
  // Only on a secure address; elsewhere two tabs may, rarely, both tell
  const locks = navigator.locks as LockManager | null | undefined;
  return locks ? locks.request(TOLD, take) : take();
}

/** The first, and how many more; as the CLI says it. */
export const summarize = (news: readonly Pick<Item, 'text'>[]): string =>
  news.length < 2 ? (news[0]?.text ?? '') : `${news[0]!.text}, and ${news.length - 1} more`;

/**
 * What is new since the last look. What waited at the first look is not news,
 * nor what waited when its kind was switched on; one that went and comes back
 * is.
 */
export class News {
  private known: Set<string> | undefined;
  /** Which kinds the last look could see. */
  private kinds: Notifications['kinds'] | undefined;

  of({ items, kinds }: Notifications): Item[] {
    return items.filter(({ id, kind }) => this.known?.has(id) === false && this.kinds?.[kind] === true && kinds[kind]);
  }

  seen({ items, kinds }: Notifications): void {
    this.known = new Set(items.map(({ id }) => id));
    this.kinds = kinds;
  }
}

/** Without a click, a key or a move for this long you may have left the page open and gone. */
const IN_USE_MS = 2 * 60_000;
const USES = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
const FOCUS = 'aio.in-use';
/** How long the other tabs get to say that they are in use. */
const ANSWER_MS = 200;

/** Whether you are using a page of the office, this one or another tab: then you see it there. */
export function watchUse(): { inUse: () => Promise<boolean>; stop: () => void } {
  let last = -Infinity;
  const used = () => (last = Date.now());
  const here = () => document.hasFocus() && Date.now() - last < IN_USE_MS;
  for (const use of USES) addEventListener(use, used, { passive: true });

  const others = 'BroadcastChannel' in window ? new BroadcastChannel(FOCUS) : undefined;
  let answered: (() => void) | undefined;
  others?.addEventListener('message', ({ data }) => {
    if (data === 'yes') answered?.();
    else if (here()) others.postMessage('yes');
  });

  return {
    inUse: async () => {
      if (here()) return true;
      if (others === undefined) return false;
      return new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), ANSWER_MS);
        answered = () => {
          clearTimeout(timer);
          resolve(true);
        };
        others.postMessage('anyone?');
      });
    },
    stop: () => {
      for (const use of USES) removeEventListener(use, used);
      others?.close();
    },
  };
}

/** Whether the service worker tells what is new in this browser (`public/sw.js`). */
export function useToldByWorker(): ComputedRef<boolean> {
  const phone = usePhone(() => subscription.value !== null);
  return computed(() => isTold(phone.data.value, subscription.value));
}

/** Tell what is new for as long as the component is there. */
export function useNotifier(): void {
  const byWorker = useToldByWorker();
  const query = useNotifications();
  const route = useRoute();
  const router = useRouter();
  const news = new News();
  const use = watchUse();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function open(project: string | undefined) {
    if (project === undefined) void router.push('/inbox');
    // In the building the project is a floor
    else if (route.path === '/office') void router.push({ path: '/office', query: { floor: projectFloorId(project) } });
    else void router.push(`/projects/${encodeURIComponent(project)}`);
  }

  async function look() {
    timer = undefined;
    const now = query.data.value;
    if (now === undefined) return;
    const fresh = news.of(now);
    news.seen(now);
    const choices = choicesOf(now);
    if (fresh.length === 0) return;
    // The worker leaves it to a page that has the focus, and tells it itself otherwise
    if (byWorker.value && (!document.hasFocus() || showsEveryPush())) return;
    const mine = await claim(fresh);
    if (mine.length === 0 || (await use.inUse())) return;
    // A popup says only what is told by popup; one sound is enough for all
    const shown = mine.filter(({ kind }) => popsUp(choices[kind]));
    const named = shown.length > 0 ? shown : mine;
    const projectId = named.length === 1 ? named[0]!.projectId : undefined;
    await tell(
      summarize(named),
      { popup: shown.length > 0, sound: mine.some(({ kind }) => sounds(choices[kind])) },
      {
        // The office tags a push so: should both come, one takes the other's place
        tag: mine[0]!.id,
        projectId,
        onClick: () => open(projectId),
      }
    );
  }

  watch(
    query.data,
    now => {
      if (now === undefined) return;
      setTitle(now.items.length);
      if (news.of(now).length === 0) {
        // Also forgets those that went
        if (timer === undefined) news.seen(now);
        return;
      }
      timer ??= setTimeout(() => void look(), GATHER_MS);
    },
    { immediate: true }
  );

  /** A tap on a notification that the worker showed. */
  const tapped = ({ data }: MessageEvent<{ type?: string; projectId?: string } | null>) => {
    if (data?.type === 'open-notification') open(data.projectId);
  };
  const worker = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  worker?.addEventListener('message', tapped);

  const stopSound = allowSoundOnUse();
  addEventListener('focus', readPopupState);
  onBeforeUnmount(() => {
    clearTimeout(timer);
    worker?.removeEventListener('message', tapped);
    stopSound();
    use.stop();
    removeEventListener('focus', readPopupState);
    setTitle(0);
  });
}

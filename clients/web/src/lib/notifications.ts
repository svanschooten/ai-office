/** Watching what there is to tell, and telling what is new once for all open tabs. */
import type { Notifications } from '@svanschooten/ai-office-contract';
import { onBeforeUnmount, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useNotifications } from '@/api/queries';
import { projectFloorId } from '@/office/model';
import { allowSoundOnUse, readPopupState, setTitle, tell } from './notifier';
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
 * What is new since the last look. What waited at the first look is not news;
 * one that went and comes back is.
 */
export class News {
  private known: Set<string> | undefined;

  of(items: readonly Item[]): Item[] {
    return items.filter(({ id }) => this.known?.has(id) === false);
  }

  seen(items: readonly Item[]): void {
    this.known = new Set(items.map(({ id }) => id));
  }
}

/** Tell what is new for as long as the component is there. */
export function useNotifier(): void {
  const query = useNotifications();
  const route = useRoute();
  const router = useRouter();
  const news = new News();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function open(items: readonly Item[]) {
    const project = items.length === 1 ? items[0]!.projectId : undefined;
    if (project === undefined) void router.push('/inbox');
    // In the building the project is a floor
    else if (route.path === '/office') void router.push({ path: '/office', query: { floor: projectFloorId(project) } });
    else void router.push(`/projects/${encodeURIComponent(project)}`);
  }

  async function look() {
    timer = undefined;
    const now = query.data.value;
    if (now === undefined) return;
    const fresh = news.of(now.items);
    news.seen(now.items);
    const { popup, sound } = now.ways;
    if (fresh.length === 0 || !(popup || sound)) return;
    const mine = await claim(fresh);
    if (mine.length === 0) return;
    await tell(summarize(mine), { popup, sound }, { tag: mine.map(({ id }) => id).join(' '), onClick: () => open(mine) });
  }

  watch(
    query.data,
    now => {
      if (now === undefined) return;
      setTitle(now.ways.title ? now.items.length : 0);
      if (news.of(now.items).length === 0) {
        // Also forgets those that went
        if (timer === undefined) news.seen(now.items);
        return;
      }
      timer ??= setTimeout(() => void look(), GATHER_MS);
    },
    { immediate: true }
  );

  const stopSound = allowSoundOnUse();
  addEventListener('focus', readPopupState);
  onBeforeUnmount(() => {
    clearTimeout(timer);
    stopSound();
    removeEventListener('focus', readPopupState);
    setTitle(0);
  });
}

/**
 * What happened while the user was away (design/GAME.md, "While you were
 * away"), from the event log: the note at the lobby's reception.
 */
import { allPages, ApiRequestError, InvalidAnswerError, type ApiEvent, type Project } from '@svanschooten/ai-office-contract';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { api } from '@/api/client';
import { live } from '@/api/live';
import { remember, remembered } from '@/lib/storage';
import { passerOf } from './behaviour';
import { projectFloorId, projectName } from './model';
import type { Target } from './things';

export interface Happened {
  kind: 'finished' | 'failed' | 'people';
  text: string;
  /** The project whose summary tells more. */
  completed?: string;
  /** Where to see it. */
  to?: Target;
}

export interface Away {
  since: string;
  happened: Happened[];
  /** There was more than is read. */
  more: boolean;
}

/** What the note tells of. */
const TYPES = [
  'project.status_changed',
  'task.updated',
  'message.failed',
  'budget.exceeded',
  'backend.unavailable',
  'backend.resumed',
  'worker.hired',
  'worker.terminated',
];

const list = (names: readonly string[]) =>
  names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} others` : names.join(', ');

/** What events, oldest first, come down to: how things ended, not each step. */
export function happenedIn(events: readonly ApiEvent[], projects: readonly Project[]): Happened[] {
  const ended = new Map<string, string>();
  const tasks = new Map<string, { project: string; to: unknown }>();
  const budgets = new Set<string>();
  const out = new Map<string, string>();
  const people = { in: new Map<string, string>(), out: new Map<string, string>() };
  const undelivered: Array<string | undefined> = [];
  for (const event of events) {
    const data = (event.data ?? {}) as { to?: unknown; taskId?: unknown; dead?: unknown; backend?: unknown; reason?: unknown; messageId?: string };
    const project = event.project_id;
    const passer = passerOf(event);
    if (passer !== undefined) people[passer.way].set(passer.who, passer.name);
    else if (event.type === 'project.status_changed' && project !== undefined) ended.set(project, String(data.to));
    else if (event.type === 'task.updated' && project !== undefined) {
      tasks.set(`${project} ${String(data.taskId)}`, { project, to: data.to });
    } else if (event.type === 'message.failed' && data.dead === true) undelivered.push(data.messageId);
    else if (event.type === 'budget.exceeded') budgets.add(project ?? '');
    else if (event.type === 'backend.unavailable') out.set(String(data.backend), String(data.reason ?? ''));
    else if (event.type === 'backend.resumed') out.delete(String(data.backend));
  }

  const known = new Map(projects.map(p => [p.id, p]));
  const nameOf = (id: string) => (known.has(id) ? projectName(known.get(id)!) : 'A project that is gone');
  /** A project that is archived has no floor. */
  const floor = (id: string, thing: Target['thing']): Pick<Happened, 'to'> =>
    known.has(id) && known.get(id)!.status !== 'archived' ? { to: { floor: projectFloorId(id), ...(thing ? { thing } : {}) } } : {};
  const done = new Map<string, number>();
  for (const { project, to } of tasks.values()) if (to === 'done') done.set(project, (done.get(project) ?? 0) + 1);

  const went = (way: 'in' | 'out', says: string): Happened[] => {
    const names = [...people[way].values()];
    return names.length === 0 ? [] : [{ kind: 'people', text: `${list(names)} ${says}` }];
  };
  const inState = (status: string) => [...ended].filter(([, to]) => to === status).map(([id]) => id);
  return [
    ...inState('completed').map((id): Happened => ({
      kind: 'finished',
      text: `${nameOf(id)} is completed`,
      ...(known.has(id) ? { completed: id } : {}),
      ...floor(id, undefined),
    })),
    ...[...done].map(
      ([id, n]): Happened => ({ kind: 'finished', text: `${nameOf(id)}: ${n} ${n === 1 ? 'task' : 'tasks'} done`, ...floor(id, 'boxes') })
    ),
    ...inState('failed').map((id): Happened => ({ kind: 'failed', text: `${nameOf(id)} failed`, ...floor(id, 'whiteboard') })),
    ...[...budgets].map(
      (id): Happened => ({ kind: 'failed', text: id === '' ? 'A budget is used up' : `${nameOf(id)} used up its budget`, ...floor(id, 'sign') })
    ),
    ...[...out].map(([backend, reason]): Happened => ({ kind: 'failed', text: `${backend} can’t be used${reason === '' ? '' : `: ${reason}`}` })),
    ...(undelivered.length === 0
      ? []
      : [
          {
            kind: 'failed',
            text: undelivered.length === 1 ? 'A message could not be delivered' : `${undelivered.length} messages could not be delivered`,
            to: { floor: 'lobby', ...(undelivered.length === 1 && undelivered[0] !== undefined ? { message: undelivered[0] } : { thing: 'mail' }) },
          } satisfies Happened,
        ]),
    ...went('in', people.in.size === 1 ? 'was hired' : 'were hired'),
    ...went('out', 'left'),
  ];
}

const SEEN = 'aio.office.seen';
/** Shorter than this isn't away. */
const AWAY_AFTER = 60_000;
/** The most events that are read from where the user left; after more, the latest of each type. */
const MOST = 2000;
const LATEST = 200;
/** How often it is noted that the user is there: a computer that sleeps misses some. */
const TICK = 10_000;

interface Mark {
  /** The last event the user was there for. */
  seq: number;
  /** When that was. */
  at: string;
}

function readMark(): Mark | undefined {
  try {
    const mark = JSON.parse(remembered(SEEN) ?? 'null') as Partial<Mark> | null;
    return typeof mark?.seq === 'number' && !Number.isNaN(Date.parse(mark.at ?? '')) ? (mark as Mark) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What happened after `since`, oldest first. When that is more than is read,
 * also how it ended: the latest of each type, so that a few that matter are
 * not lost among many that don't.
 */
export async function eventsSince(since: number): Promise<{ events: ApiEvent[]; more: boolean }> {
  const events = await allPages<ApiEvent>(query => api.getEvents({ ...query, since, types: TYPES.join(',') }), { max: MOST });
  if (events.length < MOST) return { events, more: false };
  const latest = await Promise.all(TYPES.map(types => api.getEvents({ since, types, last: LATEST })));
  const all = new Map([...events, ...latest.flatMap(page => page.items)].map(e => [e.seq, e]));
  return { events: [...all.values()].sort((a, b) => a.seq - b.seq), more: all.size > events.length };
}

/** Whether asking again may help: no answer, or the daemon has trouble. Not when it is another office's. */
const passing = (error: unknown) =>
  !(error instanceof InvalidAnswerError) && !(error instanceof ApiRequestError && error.status < 500);

/**
 * The note for who comes back: to the building, to its tab, or with the
 * daemon after it was lost. It is kept, here and in this browser, until it
 * is read.
 */
export function useAway(projects: () => readonly Project[]) {
  const found = shallowRef<{ since: string; events: ApiEvent[]; more: boolean }>();
  const isRead = ref(false);
  const away = computed<Away | undefined>(() =>
    found.value === undefined
      ? undefined
      : { since: found.value.since, happened: happenedIn(found.value.events, projects()), more: found.value.more }
  );
  const unread = computed(() => !isRead.value && (away.value?.happened.length ?? 0) > 0);

  const there = () => !document.hidden && live.status === 'live';
  /** Looking back: until that is known nothing counts as seen. */
  let looking = false;
  /** It failed, and is tried again. */
  let owed = false;
  let gone = false;
  /** When the user was last known to be there. */
  let alive = Date.now();
  const slept = () => Date.now() - alive > AWAY_AFTER;
  function stamp() {
    if (looking || owed || unread.value || live.seq === undefined) return;
    remember(SEEN, JSON.stringify({ seq: live.seq, at: new Date(slept() ? alive : Date.now()).toISOString() } satisfies Mark));
  }
  async function look() {
    if (looking) return;
    alive = Date.now();
    const mark = readMark();
    if (mark === undefined || Date.now() - Date.parse(mark.at) < AWAY_AFTER) return stamp();
    looking = true;
    try {
      const { events, more } = await eventsSince(mark.seq);
      owed = false;
      // Nothing new leaves the last note to be read again
      if (!gone && happenedIn(events, projects()).length > 0) {
        found.value = { since: mark.at, events, more };
        isRead.value = false;
      }
    } catch (error) {
      // Of another office: begin again from now
      owed = passing(error);
    } finally {
      looking = false;
      if (!gone && there()) stamp();
    }
  }

  // At once: what comes with the stream after it was lost was not seen yet
  watch(() => live.status, (now, before) => {
    if (now === 'live') void look();
    else if (before === 'live' && !document.hidden) stamp();
  }, { immediate: true, flush: 'sync' });
  /** Still there, or back from a computer that slept, which hides no tab. */
  function stay() {
    if (!there()) return false;
    if (slept()) {
      void look();
      return false;
    }
    alive = Date.now();
    return true;
  }
  watch(() => live.seq, () => {
    if (stay()) stamp();
  }, { flush: 'sync' });
  const onSight = () => {
    if (document.hidden) {
      if (live.status === 'live') stamp();
    } else if (live.status === 'live') void look();
  };
  const onLeave = () => {
    if (there()) stamp();
  };
  let clock: ReturnType<typeof setInterval> | undefined;
  onMounted(() => {
    clock = setInterval(() => {
      if (owed && there()) void look();
      else if (stay()) stamp();
    }, TICK);
    document.addEventListener('visibilitychange', onSight);
    window.addEventListener('pagehide', onLeave);
  });
  onBeforeUnmount(() => {
    onLeave();
    clearInterval(clock);
    gone = true;
    document.removeEventListener('visibilitychange', onSight);
    window.removeEventListener('pagehide', onLeave);
  });

  function read() {
    if (!unread.value) return;
    isRead.value = true;
    stamp();
  }
  return { away, unread, read };
}

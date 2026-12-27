/**
 * What people do with their state and with what happens (design/GAME.md,
 * "Workers" and "What events look like"). Pure. Where someone is and what
 * they say is real; only the way there is made up.
 */
import type { ApiEvent, Project } from '@svanschooten/ai-office-contract';
import { writersOf } from '@/api/keys';
import { hashOf } from './seats';

/** How long someone is idle before they go to the lounge or the roof: workers are, for a moment, between turns. */
export const REST_AFTER = 60_000;

/** Whether a project's team is at the meeting table: its plan is being made, or waits for the user. */
export const meets = (status: Project['status'] | undefined): boolean =>
  status === 'planning' || status === 'awaiting_plan_approval';

interface Office {
  workers: ReadonlyArray<{ id: string; status?: string | undefined; projectId?: string | undefined }>;
  projects: ReadonlyArray<Pick<Project, 'id' | 'status'>>;
}

/** Whether someone takes their break on the roof this day, and not in the lounge: one in three, others each day. By other bits than their outfit, or they would all dress alike. */
export const takesAir = (id: string, now: Date): boolean => ((hashOf(id) >>> 4) + dayOf(now)) % 3 === 0;
/** Days counted on, by the user's calendar: those of the month start over, so that two in a row can be alike. */
const dayOf = (now: Date) => Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000;

/** Who has been idle long enough for a break. */
export class Breaks {
  /** Since when, by worker. */
  private since = new Map<string, number>();
  /** Those who were idle at the first look: since when is in the events. */
  private unsure: Set<string> | undefined;

  /**
   * The office as it is `now`. `events` tell how long those who are idle at
   * the first look have been: from before the page was opened, undefined as
   * long as they haven't been read.
   */
  update({ workers, projects }: Office, now: number, events: readonly ApiEvent[] | undefined): Set<string> {
    const meeting = new Set(projects.filter(p => meets(p.status)).map(p => p.id));
    // At the meeting table they are not on a break, nor waiting for one
    const idle = workers.filter(w => w.status === 'idle' && !meeting.has(w.projectId ?? ''));
    const before = this.unsure;
    const unsure = new Set(idle.map(w => w.id).filter(id => before === undefined || before.has(id)));
    const since = new Map<string, number>();
    for (const { id, projectId } of idle) {
      since.set(id, events !== undefined && unsure.has(id) ? lastBusy(id, projectId, events) : (this.since.get(id) ?? now));
    }
    this.since = since;
    this.unsure = events === undefined ? unsure : new Set();
    return new Set([...since].filter(([, from]) => now - from >= REST_AFTER).map(([id]) => id));
  }
}

/** When someone last did something, or their team left the meeting table. */
function lastBusy(id: string, projectId: string | undefined, events: readonly ApiEvent[]): number {
  const leftTable = (e: ApiEvent) =>
    e.type === 'project.status_changed' &&
    projectId !== undefined &&
    e.project_id === projectId &&
    meets((e.data as { from?: Project['status'] } | undefined)?.from);
  const times = events.filter(e => e.worker_id === id || leftTable(e)).map(e => Date.parse(e.ts));
  return Math.max(-Infinity, ...times.filter(t => !Number.isNaN(t)));
}

/** What an event looks like on a floor. People go by their `id`. */
export type Reaction =
  /** Someone walks over to someone else and says what it is about. */
  | { kind: 'visit'; from: string; to: string; text: string; message: string | undefined }
  /** A letter goes to the post box, or comes from it. */
  | { kind: 'letter'; from: string }
  | { kind: 'letter'; to: string }
  | { kind: 'tool'; who: string; tool: string; ok: boolean }
  /** Someone walks through the lobby: in from the street to the elevator, or out. */
  | { kind: 'pass'; who: string; name: string; position: string | undefined; way: 'in' | 'out' };

/** What an event looks like to those who are on the floor; nothing, for most. */
export function reactionTo(event: ApiEvent, here: ReadonlySet<string>): Reaction | undefined {
  if (event.type === 'tool.call') {
    const { tool, ok } = (event.data ?? {}) as { tool?: unknown; ok?: unknown };
    if (event.worker_id === undefined || !here.has(event.worker_id) || typeof tool !== 'string') return undefined;
    return { kind: 'tool', who: event.worker_id, tool, ok: ok !== false };
  }
  if (event.type !== 'message.sent') return undefined;
  const data = (event.data ?? {}) as { messageId?: string; from?: unknown; to?: unknown; subject?: unknown };
  const on = (address: unknown) => writersOf({ from: address }).find(id => here.has(id));
  const from = on(data.from);
  const to = on(data.to);
  if (from !== undefined && to !== undefined) {
    if (from === to) return undefined;
    return { kind: 'visit', from, to, text: typeof data.subject === 'string' ? data.subject : '', message: data.messageId };
  }
  if (from !== undefined) return { kind: 'letter', from };
  return to === undefined ? undefined : { kind: 'letter', to };
}

/** Who comes or goes, as the lobby sees it. */
export function passerOf(event: ApiEvent): Extract<Reaction, { kind: 'pass' }> | undefined {
  const way = event.type === 'worker.hired' ? 'in' : event.type === 'worker.terminated' ? 'out' : undefined;
  if (way === undefined || event.worker_id === undefined) return undefined;
  const { name, position } = (event.data ?? {}) as { name?: unknown; position?: unknown };
  return {
    kind: 'pass',
    who: event.worker_id,
    name: typeof name === 'string' ? name : event.worker_id,
    position: typeof position === 'string' ? position : undefined,
    way,
  };
}

/** Whether a subject says only what kind of message it is, as that of one worker's note to another does. */
export const isBare = (subject: string): boolean => /^(Re: )*(Note|Question( from .*)?)?$/.test(subject);

/**
 * What people do with their state and with what happens (design/GAME.md,
 * "Workers" and "What events look like"). Pure. Where someone is and what
 * they say is real; only the way there is made up.
 */
import type { ApiEvent, Project } from '@ai-office/contract';
import { writersOf } from '@/api/keys';

/** How long someone is idle before they go to the lounge: workers are, for a moment, between turns. */
export const REST_AFTER = 60_000;

interface Someone {
  id: string;
  status?: string | undefined;
}

/** Who has been idle long enough for a break. */
export class Breaks {
  /** Since when, by worker. */
  private since: Map<string, number> | undefined;

  /**
   * The workers as they are `now`. The first time, `events` tell who became
   * idle just before: the others have been for longer.
   */
  update(workers: readonly Someone[], now: number, events: readonly ApiEvent[] = []): Set<string> {
    const before = this.since;
    const since = new Map<string, number>();
    for (const { id, status } of workers) {
      if (status !== 'idle') continue;
      since.set(id, before === undefined ? lastBusy(id, events) : (before.get(id) ?? now));
    }
    this.since = since;
    return new Set([...since].filter(([, from]) => now - from >= REST_AFTER).map(([id]) => id));
  }
}

function lastBusy(id: string, events: readonly ApiEvent[]): number {
  const times = events.filter(e => e.worker_id === id).map(e => Date.parse(e.ts));
  return Math.max(-Infinity, ...times.filter(t => !Number.isNaN(t)));
}

/** Whether a project's team is at the meeting table: its plan is being made, or waits for the user. */
export const meets = (status: Project['status'] | undefined): boolean =>
  status === 'planning' || status === 'awaiting_plan_approval';

/** What an event looks like on a floor. People go by their `id`. */
export type Reaction =
  /** Someone walks over to someone else and says what it is about. */
  | { kind: 'visit'; from: string; to: string; text: string; message: string | undefined }
  /** A letter goes to the post box, or comes from it. */
  | { kind: 'letter'; from: string }
  | { kind: 'letter'; to: string }
  | { kind: 'tool'; who: string; tool: string; ok: boolean };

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

/** Whether a subject says only what kind of message it is, as that of one worker's note to another does. */
export const isBare = (subject: string): boolean => /^(Re: )*(Note|Question( from .*)?)?$/.test(subject);

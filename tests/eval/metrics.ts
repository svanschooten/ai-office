/**
 * What an eval run measures, from the office's event log and the user's
 * inbox: the same numbers come out of any office, kept or replayed.
 */
import type { OfficeEvent } from '@ai-office/core/events';

export interface Tokens {
  input: number;
  output: number;
  /** Input tokens served from the provider's prompt cache. */
  cached: number;
}

export interface RunMetrics {
  completed: boolean;
  /** From the project's creation to its completion, or to the last event. */
  seconds: number;
  tasks: {
    created: number;
    done: number;
    /** Times a review handed a task back to be done again. */
    sentBack: number;
  };
  turns: { total: number; failed: number };
  modelCalls: { total: number; failed: number };
  toolCalls: { total: number; failed: number };
  /** Messages given up on: no one acted on them. */
  deadMessages: number;
  stalls: {
    /** Times the office found the project not moving and asked its manager. */
    asked: number;
    /** Times it was still not moving after that, and the user was told. */
    escalated: number;
  };
  tokens: Tokens;
  /** Tokens by the position that used them; `ceo` for the CEO. */
  tokensByPosition: Record<string, Tokens>;
}

/** An item of the user's inbox, as `inbox list` gives it. */
export interface Notice {
  text: string;
}

/**
 * The subject of the stall monitor's notice to the user, which goes to the
 * inbox and not the event log (runtime/stall-monitor.ts). An unread notice's
 * text starts with its subject; the manager's is "The project stalled".
 */
const ESCALATED = 'Project stalled';

type Data = Record<string, unknown>;
const data = (event: OfficeEvent) => event.data as Data;
const count = (events: OfficeEvent[], type: string, failed = false) =>
  events.filter(e => e.type === type && (!failed || data(e).ok === false))
    .length;
const none = (): Tokens => ({ input: 0, output: 0, cached: 0 });

/** The metrics of a run whose office held one project. */
export function metrics(
  events: OfficeEvent[],
  inbox: Notice[] = []
): RunMetrics {
  // Workers by id, to their position
  const positions = new Map<string, string>();
  for (const event of events) {
    if (event.type === 'worker.hired' && event.workerId !== undefined) {
      positions.set(event.workerId, String(data(event).position));
    }
  }
  const position = (actor: string) =>
    actor.startsWith('worker:')
      ? (positions.get(actor.slice('worker:'.length)) ?? 'unknown')
      : actor;

  const tokens = none();
  const tokensByPosition: Record<string, Tokens> = {};
  for (const event of events) {
    if (event.type !== 'llm.call') continue;
    const call = data(event);
    const own = (tokensByPosition[position(event.actor)] ??= none());
    for (const [key, field] of [
      ['input', 'inputTokens'],
      ['output', 'outputTokens'],
      ['cached', 'cachedTokens'],
    ] as const) {
      const n = typeof call[field] === 'number' ? call[field] : 0;
      tokens[key] += n;
      own[key] += n;
    }
  }

  const created = events.find(e => e.type === 'project.created');
  const completed = events.find(e => e.type === 'project.completed');
  const end = completed ?? events.at(-1);
  const seconds =
    created === undefined || end === undefined
      ? 0
      : Math.round((Date.parse(end.ts) - Date.parse(created.ts)) / 1000);

  const moves = events.filter(e => e.type === 'task.updated').map(data);
  return {
    completed: completed !== undefined,
    seconds,
    tasks: {
      created: count(events, 'task.created'),
      // A manager accepting a task again logs a move from done to done
      done: [...lastStatuses(moves).values()].filter(to => to === 'done')
        .length,
      // A review sends a task back by opening it again, or by giving it to
      // someone else, who starts from the beginning
      sentBack: moves.filter(
        move =>
          move.from === 'review' && (move.to === 'ready' || move.to === 'todo')
      ).length,
    },
    turns: {
      total: count(events, 'turn.finished'),
      failed: count(events, 'turn.finished', true),
    },
    modelCalls: {
      total: count(events, 'llm.call'),
      failed: count(events, 'llm.call', true),
    },
    toolCalls: {
      total: count(events, 'tool.call'),
      failed: count(events, 'tool.call', true),
    },
    deadMessages: events.filter(
      e => e.type === 'message.failed' && data(e).dead === true
    ).length,
    // The subject the stall monitor asks with (runtime/stall-monitor.ts)
    stalls: {
      asked: events.filter(
        e =>
          e.type === 'message.sent' && data(e).subject === 'The project stalled'
      ).length,
      escalated: inbox.filter(notice => notice.text.includes(ESCALATED)).length,
    },
    tokens,
    tokensByPosition,
  };
}

/** Each task's status after its last move. */
function lastStatuses(moves: Data[]): Map<unknown, unknown> {
  return new Map(moves.map(move => [move.taskId, move.to]));
}

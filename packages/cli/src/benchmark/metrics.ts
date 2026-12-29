/**
 * What an eval run measures, from the office's event log, the user's inbox
 * and the workers' stored answers: the same numbers come out of any office,
 * kept or replayed.
 */
import type {
  OfficeEvent,
  TaskChecksEventData,
} from '@svanschooten/ai-office-core/events';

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
  /**
   * Times the project's checks ran at a hand-in (`.ai-office/checks.yaml`),
   * and times they sent the task straight back. One where no check could
   * run, such as without a sandbox, doesn't count.
   */
  checkRuns: { total: number; sentBack: number };
  turns: { total: number; failed: number };
  modelCalls: { total: number; failed: number };
  toolCalls: { total: number; failed: number };
  /** Messages given up on: no one acted on them. */
  deadMessages: number;
  /**
   * Turns that took up a message an earlier turn already had: mostly a
   * hand-in or a block that came back because its task wasn't decided. A
   * task that goes on after its question was answered doesn't count.
   */
  redeliveries: number;
  /**
   * Answers that claim what the turn didn't do: a call to an office tool
   * that didn't run in it, raw tool-call markup, the record of a turn's
   * actions written more than once, or a copy of the office's record. The
   * office's own `turn.unbacked_claim` events count too. Null
   * when the answers couldn't be read.
   */
  unbackedClaims: number | null;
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

/** A worker's stored answer, from `GET /workers/{id}/history`. */
export interface Answer {
  workerId: string;
  content: string;
  createdAt: string;
}

/** Office tools that change something: an answer may claim to have called one. */
const ACTION_TOOLS = [
  'ask_user',
  'ask_worker',
  'escalate',
  'execute_code',
  'execute_command',
  'manage_project_doc',
  'notify_worker',
  'project_complete',
  'report_status',
  'request_staff',
  'respond',
  'submit_plan',
  'take_screenshot',
  'task_assign',
  'task_block',
  'task_create',
  'task_start',
  'task_submit',
  'task_update',
  'write_file',
  'write_note',
];
/**
 * Arguments of those tools. A call counts as written when it names one, or a
 * task: `respond(req, res)` in prose is a function of the project, not a call.
 */
const ARGUMENTS = [
  'action',
  'args',
  'code',
  'command',
  'content',
  'description',
  'language',
  'message',
  'messageId',
  'messageIds',
  'path',
  'position',
  'question',
  'reason',
  'response',
  'status',
  'summary',
  'taskId',
  'task_id',
  'title',
  'workerId',
];
const CLAIMED_CALL = new RegExp(
  `\\b(${ACTION_TOOLS.join('|')})\\(\\s*\\{?\\s*(?:["']?(?:${ARGUMENTS.join('|')})["']?\\s*[:=]|["']?T\\d+\\b)`,
  'g'
);
/** The record of a turn's actions, as the office writes it (worker/turn-actions.ts). */
const ACTION_RECORD = /\(Done in this turn: /g;
/**
 * The office's record when it opens a prompt, not part of an answer
 * (runtime/conversation-context.ts): an answer that holds it copied it.
 */
const OFFICE_RECORD = '[Office record]';
/** A tool call the backend couldn't parse comes back as text. */
const TOOL_MARKUP = /<\/?tool_call>/;
/** How far apart an answer's storing and its turn's end may be. */
const SAME_TURN_MS = 2000;

/**
 * How the inbox lists the stall monitor's notice to the user, which goes there
 * and not to the event log (runtime/stall-monitor.ts): an unread notice's text
 * starts with its intent and subject. The manager's is "The project stalled".
 */
const ESCALATED = '[notification] Project stalled';

type Data = Record<string, unknown>;
const data = (event: OfficeEvent) => event.data as Data;
const count = (events: OfficeEvent[], type: string, failed = false) =>
  events.filter(e => e.type === type && (!failed || data(e).ok === false))
    .length;
const none = (): Tokens => ({ input: 0, output: 0, cached: 0 });

/** The metrics of a run whose office held one project. */
export function metrics(
  events: OfficeEvent[],
  inbox: Notice[] = [],
  answers: Answer[] | null = []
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

  const turns = finishedTurns(events);
  // The office says which answers it caught; it stores them cleaned, so
  // only the rest are judged from what was stored
  const caught = events.filter(e => e.type === 'turn.unbacked_claim').length;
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
    checkRuns: {
      total: events.filter(
        e =>
          e.type === 'task.checks' &&
          (data(e).results as TaskChecksEventData['results']).some(
            result => result.outcome !== 'not_run'
          )
      ).length,
      sentBack: events.filter(
        e => e.type === 'task.checks' && data(e).sentBack === true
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
    redeliveries: redeliveries(turns),
    unbackedClaims:
      answers === null
        ? null
        : caught + answers.filter(answer => unbacked(answer, turns)).length,
    // The subject the stall monitor asks with (runtime/stall-monitor.ts)
    stalls: {
      asked: events.filter(
        e =>
          e.type === 'message.sent' && data(e).subject === 'The project stalled'
      ).length,
      escalated: inbox.filter(notice => notice.text.startsWith(ESCALATED))
        .length,
    },
    tokens,
    tokensByPosition,
  };
}

/** Each task's status after its last move. */
function lastStatuses(moves: Data[]): Map<unknown, unknown> {
  return new Map(moves.map(move => [move.taskId, move.to]));
}

/** A turn that ended well, with the messages it took and the tools that ran. */
interface Turn {
  workerId: string;
  end: number;
  messageIds: string[];
  /** The task message the turn was on, if it was on one. */
  task: string | undefined;
  tools: Set<string>;
  /** Whether the office caught a claim in it. */
  caught: boolean;
}

/** The workers' turns that ended well, in the order they ended. */
function finishedTurns(events: OfficeEvent[]): Turn[] {
  const running = new Map<string, Set<string>>();
  const caught = new Set<string>();
  const turns: Turn[] = [];
  for (const event of events) {
    if (!event.actor.startsWith('worker:')) continue;
    const workerId = event.actor.slice('worker:'.length);
    if (event.type === 'turn.started') {
      running.set(workerId, new Set());
      caught.delete(workerId);
    } else if (event.type === 'turn.unbacked_claim') {
      caught.add(workerId);
    } else if (event.type === 'tool.call' && data(event).ok !== false) {
      running.get(workerId)?.add(String(data(event).tool));
    } else if (event.type === 'turn.finished') {
      const tools = running.get(workerId) ?? new Set<string>();
      running.delete(workerId);
      if (data(event).ok !== true) continue;
      const { messageId, messageIds: ids, messageType } = data(event);
      turns.push({
        workerId,
        end: Date.parse(event.ts),
        messageIds: Array.isArray(ids) ? ids.map(String) : [],
        task: messageType === 'task' ? String(messageId) : undefined,
        tools,
        caught: caught.has(workerId),
      });
    }
  }
  return turns;
}

/** Turns that took up a message an earlier turn already had. */
function redeliveries(turns: Turn[]): number {
  const seen = new Set<string>();
  // Tasks put aside for a question: they come back with its answer
  const waiting = new Set<string>();
  let again = 0;
  for (const turn of turns) {
    if (turn.messageIds.some(id => seen.has(id) && !waiting.has(id))) again++;
    for (const id of turn.messageIds) {
      seen.add(id);
      waiting.delete(id);
    }
    if (turn.task !== undefined && turn.tools.has('ask_worker')) {
      waiting.add(turn.task);
    }
  }
  return again;
}

/** Whether an answer claims what its turn didn't do. */
function unbacked(answer: Answer, turns: Turn[]): boolean {
  const at = Date.parse(answer.createdAt);
  const turn = turns
    .filter(
      t =>
        t.workerId === answer.workerId && Math.abs(t.end - at) <= SAME_TURN_MS
    )
    .sort((a, b) => Math.abs(a.end - at) - Math.abs(b.end - at))[0];
  // An answer no turn ended with (one of an earlier run) isn't judged
  if (turn === undefined || turn.caught) return false;
  const text = answer.content;
  if (TOOL_MARKUP.test(text) || text.includes(OFFICE_RECORD)) return true;
  if ((text.match(ACTION_RECORD) ?? []).length > 1) return true;
  return [...text.matchAll(CLAIMED_CALL)].some(
    ([, tool]) => !turn.tools.has(tool!)
  );
}

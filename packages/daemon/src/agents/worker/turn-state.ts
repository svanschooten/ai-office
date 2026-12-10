/**
 * What a worker's running turn has done with its input, and the board news
 * in it that waits for a manager's decision.
 */
import type { StoredMessage } from '@ai-office/core/message';
import type { AskedQuestion } from '../../runtime/turn-runner';

/** What the running turn has done with its mail. */
export interface TurnState {
  id: string;
  taskId?: string | undefined;
  /** Questions asked in this turn; the turn ends to wait for the replies. */
  asked: AskedQuestion[];
  mail: Set<string>;
  /** Board news in the mail that asks for a decision, by message id. */
  submissions: Map<string, Decision>;
  handled: Set<string>;
  responded: Set<string>;
  /** Whether the model reported what it handled with `mark_handled`. */
  marked: boolean;
  /** The calls that changed something, described for the history. */
  actions: string[];
  /** The tools that ran without error, lookups too. */
  ran: Set<string>;
}

/**
 * A message from the board that the manager answers by deciding on its task:
 * a submission while the task is in review, a block while it is blocked.
 */
export interface Decision {
  taskId: string;
  waitsIn: 'review' | 'blocked';
}

/** The board news among a turn's mail that asks for a decision. */
export function submissionsIn(
  mail: readonly StoredMessage[]
): Map<string, Decision> {
  const decisions = new Map<string, Decision>();
  for (const message of mail) {
    const taskId = message.metadata?.['taskId'];
    if (typeof taskId !== 'string') continue;
    if (/ submitted: /.test(message.subject)) {
      decisions.set(message.id, { taskId, waitsIn: 'review' });
    } else if (/ blocked: /.test(message.subject)) {
      decisions.set(message.id, { taskId, waitsIn: 'blocked' });
    }
  }
  return decisions;
}

/** How to decide on a task, by where it waits. */
export function howToDecide({ taskId, waitsIn }: Decision): string {
  return waitsIn === 'review'
    ? `${taskId} still waits in review: accept it with task_update status 'done', or send it back with status 'ready' and a note.`
    : `${taskId} is still blocked: hand it back to its owner with task_update status 'ready' and a note on how to go on, give it to someone else with task_assign, or call it off with status 'cancelled'.`;
}

/** How to decide on each task the news is about, once per task. */
function howToDecideAll(waiting: ReadonlyMap<string, Decision>): string {
  const byTask = new Map([...waiting.values()].map(d => [d.taskId, d]));
  return [...byTask.values()].map(howToDecide).join(' ');
}

/** What a manager is told about board news it hasn't decided on. */
export function decideNote(waiting: ReadonlyMap<string, Decision>): string {
  return `Its message stays in your inbox until you decide. ${howToDecideAll(waiting)}`;
}

/** The reminder when a turn would end with board news undecided. */
export function remindToDecide(waiting: ReadonlyMap<string, Decision>): string {
  return `Decide now, before your turn ends. ${howToDecideAll(waiting)}`;
}

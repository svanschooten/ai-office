/**
 * What a worker's running turn has done with its input, and the board news
 * in it that waits for a manager's decision.
 */
import type { StoredMessage } from '@svanschooten/ai-office-core/message';
import { INSTEAD_OF_HAND_BACK } from '../../runtime/tasks/reviews';
import { isAsleep } from '../../store/repositories/message-leases';
import type { AskedQuestion, AsleepInput } from '../../runtime/turn-runner';
import type { UserNotice } from '../../runtime/user-notices';

/**
 * How many turns may end with board news undecided before it stops waking
 * its manager. Enough to get past a bad answer or two; a model that still
 * decides nothing won't the next time either, and every turn costs calls.
 */
export const MAX_UNDECIDED_TURNS = 5;

/** What the running turn has done with its mail. */
export interface TurnState {
  id: string;
  taskId?: string | undefined;
  /** The board's task it hands out, e.g. T3. */
  boardTask?: string | undefined;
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
  /** Tools called inside another call's arguments, and not run since. */
  lost: Set<string>;
  /** The turn reached its limit on steps or tokens, or is about to. */
  cutShort: boolean;
}

/**
 * A message from the board that the manager answers by deciding on its task:
 * a submission while the task is in review, a block while it is blocked.
 */
export interface Decision {
  taskId: string;
  waitsIn: 'review' | 'blocked';
  /** A blocked task that went back to its owner too often to go again. */
  noHandBack?: boolean | undefined;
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
export function howToDecide({ taskId, waitsIn, noHandBack }: Decision): string {
  if (waitsIn === 'blocked' && noHandBack === true) {
    return `${taskId} is still blocked, and can't go back to its owner again. ${INSTEAD_OF_HAND_BACK}`;
  }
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

/** The reminder when a lead closed the last task and leaves it at that. */
export const REMIND_TO_COMPLETE =
  "Every task is done or cancelled, and the project is still open. If the result matches the project description, call project_complete now: saying so doesn't complete it. If something is missing, make a task for it with task_create. If the user asked you to wait, leave it open.";

/** The reminder when a lead ends its planning without submitting the plan. */
export const REMIND_TO_SUBMIT_PLAN =
  "The project waits for your plan: nobody starts before the user approves it. If the plan isn't in the Plan section yet, write it there with manage_project_doc, action 'update_plan'. Then call submit_plan now: saying so doesn't submit it. If the user asked you to wait, leave it.";

/**
 * Said before the last step a turn has, to a worker with work to hand in, a
 * decision to make, a plan to submit or a project to complete: cut off without
 * a word, it would do the same again in its next turn, or have none. Undefined
 * when there is nothing to settle.
 */
export function lastStepNote(
  waiting: ReadonlyMap<string, Decision>,
  open: readonly string[],
  toComplete: boolean,
  toSubmitPlan = false,
  /** What to say of a checkpoint to place. */
  toPlace?: string
): string | undefined {
  if (
    waiting.size === 0 &&
    open.length === 0 &&
    !toComplete &&
    !toSubmitPlan &&
    toPlace === undefined
  ) {
    return undefined;
  }
  const lines = ['This turn has reached its limit: this is its last step.'];
  if (waiting.size > 0) lines.push(howToDecideAll(waiting));
  if (toComplete) lines.push(REMIND_TO_COMPLETE);
  if (toSubmitPlan) lines.push(REMIND_TO_SUBMIT_PLAN);
  if (toPlace !== undefined) lines.push(toPlace);
  if (open.length > 0) {
    lines.push(
      `Your open tasks: ${open.join(', ')}. For one that meets its definition of done, call task_submit now. For one you can't go on with, call task_block. If neither is so, call no tool: write in two or three sentences what is done and what is left, and you go on from there in your next turn.`
    );
  }
  return lines.join(' ');
}

/** The notice that a manager doesn't decide on a task. */
function undecidedNotice(
  { taskId, waitsIn }: Decision,
  manager: { id: string; name: string; projectId: string }
): UserNotice {
  const { id, name, projectId } = manager;
  return {
    notify: {
      kind: 'problems',
      text: 'A task waits, and its project manager does not decide on it',
    },
    subject: `${taskId} waits for a decision`,
    markdown: `Task ${taskId} of project ${projectId} ${
      waitsIn === 'review' ? 'is handed in' : 'is blocked'
    }, and ${name} (project manager) ended ${MAX_UNDECIDED_TURNS} turns without deciding on it. The office no longer wakes ${name} for it. See the task with \`ai-office task show ${taskId} --project ${projectId}\`, then tell ${name} what to do with \`ai-office message send worker:${id} "<text>" --project ${projectId}\`, or call the task off with \`ai-office task cancel ${taskId} --project ${projectId}\`.`,
    projectId,
    metadata: { projectId, taskId, undecided: waitsIn },
  };
}

/**
 * The board news that stops waking its manager after this turn, and what
 * the user is told: once per task, when the limit is reached. While the
 * manager waits for an answer, that answer wakes it, and the turn after it
 * is the one that counts.
 */
export function stopWaking(
  mail: readonly StoredMessage[],
  undecided: ReadonlyMap<string, Decision>,
  manager: { id: string; name: string; projectId: string },
  awaitsAnswer: boolean
): { asleep: AsleepInput[]; notices: UserNotice[] } {
  const asleep: AsleepInput[] = [];
  const notices = new Map<string, UserNotice>();
  for (const message of mail) {
    const decision = undecided.get(message.id);
    const turns = message.deferrals + 1;
    if (decision === undefined || turns < MAX_UNDECIDED_TURNS) continue;
    asleep.push({ id: message.id, counted: !awaitsAnswer });
    // Past the limit and awake: from an office without this limit
    const news = turns === MAX_UNDECIDED_TURNS || !isAsleep(message);
    if (news && !awaitsAnswer) {
      notices.set(decision.taskId, undecidedNotice(decision, manager));
    }
  }
  return { asleep, notices: [...notices.values()] };
}

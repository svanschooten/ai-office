/**
 * What a turn did, for its history: the calls that changed something. A
 * turn's tool results are not kept (ADR-026), and a small model often ends a
 * turn with no answer, so without this record a later turn sees the request
 * but not what was done about it, and does it again.
 *
 * The record is kept beside the answer, not in it, and shown in the office's
 * voice at the start of the next prompt (runtime/conversation-context.ts). In
 * the model's own answers, as code-like `tool(...)` calls, a small model
 * copied it into later answers instead of calling the tools.
 */
import type { AnswerMetadata } from '../../runtime/conversation-context';
import type { TaskRun } from '@svanschooten/ai-office-core/tasks';
import { outcomeOf } from '../../runtime/tasks/runs';
import { commandWords, isScratch } from '../../tools/command-line';
import { LOOKUP_TOOLS } from '../lookup-filter';

/**
 * Tools that change nothing in the office besides the lookups: the turn's
 * books, and reading a playbook. A playbook's text isn't kept for the next
 * turn, so a record of reading it would only tell that turn not to read it
 * again. It isn't a lookup either: its text stays for the whole turn.
 */
const BOOKKEEPING: readonly string[] = ['mark_handled', 'read_playbook'];

/** The arguments that say what a call did, in the order they are shown. */
const SHOWN = [
  'task_id',
  'status',
  'owner',
  'path',
  'action',
  'workerId',
  'messageId',
  'position',
  'title',
  'command',
  'args',
  // What was said, clipped: enough to know which question was answered
  'message',
  'response',
  'question',
  'reason',
] as const;

/** Longest a shown argument gets. */
const MAX_VALUE = 60;

/** Whether a call of the tool with these arguments changed something. */
export function isAction(toolId: string, args: unknown): boolean {
  if (LOOKUP_TOOLS.includes(toolId) || BOOKKEEPING.includes(toolId)) {
    return false;
  }
  // The project document tool also reads
  return !(toolId === 'manage_project_doc' && field(args, 'action') === 'read');
}

/** Arguments that hold what was said, shown in quotes. */
const SAID: readonly string[] = ['message', 'response', 'question', 'reason'];

/**
 * A call, in plain words with the arguments that tell it apart:
 * `task_update with task_id T1, status done`. One that ran a program says how
 * that ended: a turn that is cut off right after it never saw it.
 */
export function describeAction(
  toolId: string,
  args: unknown,
  result?: unknown
): string {
  const shown = SHOWN.flatMap(name => {
    const value = field(args, name);
    if (value === undefined) return [];
    let text = String(value).replace(/\s+/g, ' ').trim();
    if (text.length > MAX_VALUE) text = `${text.slice(0, MAX_VALUE - 1)}…`;
    return [`${name} ${SAID.includes(name) ? `"${text}"` : text}`];
  });
  const run = runOf(toolId, args, result);
  return (
    (shown.length === 0 ? toolId : `${toolId} with ${shown.join(', ')}`) +
    (run === undefined ? '' : `, which ${outcomeOf(run)}`)
  );
}

/** The program a call ran and how it ended, if it ran one. */
export function runOf(
  toolId: string,
  args: unknown,
  result: unknown
): Pick<TaskRun, 'command' | 'exitCode' | 'timedOut' | 'scratch'> | undefined {
  if (toolId !== 'execute_command' && toolId !== 'execute_code') {
    return undefined;
  }
  if (typeof result !== 'object' || result === null) return undefined;
  const { exitCode, timedOut } = result as Record<string, unknown>;
  if (typeof exitCode !== 'number' && exitCode !== null) return undefined;
  const ended = { exitCode, timedOut: timedOut === true };
  if (toolId === 'execute_code') {
    const command = `a ${field(args, 'language') ?? ''} script`;
    return { command, ...ended, scratch: true };
  }
  const command = commandOf(args);
  const words = commandWords(command) ?? command.split(/\s+/);
  return { command, ...ended, ...(isScratch(words) ? { scratch: true } : {}) };
}

/**
 * The command of a call on one line, the same each time it is run: a small
 * model often gives the arguments twice, in `command` and in `args`.
 */
function commandOf(args: unknown): string {
  const line = String(field(args, 'command') ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const rest = String(field(args, 'args') ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const whole =
    rest === '' || line.endsWith(` ${rest}`) ? line : `${line} ${rest}`;
  const cwd = String(field(args, 'cwd') ?? '').replace(/^\.\/|\/+$/g, '');
  return cwd === '' || cwd === '.' || cwd === '/workspace'
    ? whole
    : `${whole} (in ${cwd})`;
}

/** The metadata to keep with an answer: none when the turn did nothing. */
export function answerMetadata(
  actions: readonly string[]
): AnswerMetadata | undefined {
  return actions.length === 0 ? undefined : { actions: [...actions] };
}

/** A plain argument of a call, or a list of strings joined, if it has one. */
function field(
  args: unknown,
  name: string
): string | number | boolean | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  const value = (args as Record<string, unknown>)[name];
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(item => typeof item === 'string')
  ) {
    return value.join(' ');
  }
  return typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
    ? value
    : undefined;
}

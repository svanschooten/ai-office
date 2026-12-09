/**
 * What a turn did, for its history: the calls that changed something, in a
 * line. A turn's tool results are not kept (ADR-026), and a small model often
 * ends a turn with no answer, so without this line a later turn sees the
 * request but not what was done about it, and does it again.
 */
import { LOOKUP_TOOLS } from '../lookup-filter';

/** Tools that only keep the turn's books; they change nothing in the office. */
const BOOKKEEPING: readonly string[] = ['mark_handled'];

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
/** Most actions a line lists; the rest are counted. */
const MAX_ACTIONS = 12;

/** Whether a call of the tool with these arguments changed something. */
export function isAction(toolId: string, args: unknown): boolean {
  if (LOOKUP_TOOLS.includes(toolId) || BOOKKEEPING.includes(toolId)) {
    return false;
  }
  // The project document tool also reads
  return !(toolId === 'manage_project_doc' && field(args, 'action') === 'read');
}

/** A call, as `tool(name: value, ...)` with the arguments that tell it apart. */
export function describeAction(toolId: string, args: unknown): string {
  const shown = SHOWN.flatMap(name => {
    const value = field(args, name);
    if (value === undefined) return [];
    const text = String(value).replace(/\s+/g, ' ').trim();
    return [
      `${name}: ${text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE - 1)}…` : text}`,
    ];
  });
  return `${toolId}(${shown.join(', ')})`;
}

/**
 * The answer as the history keeps it: with a line on what the turn did, if
 * it did anything.
 */
export function withActions(text: string, actions: readonly string[]): string {
  if (actions.length === 0) return text;
  const listed = actions.slice(0, MAX_ACTIONS);
  const more = actions.length - listed.length;
  const line = `(Done in this turn: ${listed.join('; ')}${more > 0 ? `; and ${more} more` : ''}.)`;
  return text.trim() === '' ? line : `${text}\n\n${line}`;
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

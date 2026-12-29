/**
 * What an answer claims to have done that no tool call did. A small model
 * copies the office's record of a turn into its own answer, or writes a call
 * the backend couldn't parse as text, and then ends its turn believing it
 * acted. Such copies are taken out of the answer, and a claim that no call
 * backs gets one note asking for the call itself.
 */
import { LOOKUP_TOOLS } from '../lookup-filter';

/**
 * Tools that only keep the turn's books, or only read a playbook; claiming
 * them changes nothing.
 */
const BOOKKEEPING: readonly string[] = ['mark_handled', 'read_playbook'];

/**
 * The office's records of a turn, as an answer may copy them: the line the
 * answer once ended with, and the note the office opens a prompt with.
 */
const RECORDS = [/\(Done in this turn: [^\n]*\)/g, /\[Office record\][^\n]*/g];

/**
 * Arguments of the office's tools. A call counts as written when it names
 * one, or a task: `respond(req, res)` in prose is a function of the project.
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
const CALL_ARGUMENT = `\\(\\s*\\{?\\s*(?:["']?(?:${ARGUMENTS.join('|')})["']?\\s*[:=]|["']?T\\d+\\b)`;

/** A tool call the backend couldn't parse comes back as text. */
const MARKUP = /<tool_call>[\s\S]*?<\/tool_call>|<\/?tool_call>/g;

/** The tools that do something, rather than look it up or keep the books. */
function actionsOf(tools: readonly string[]): string[] {
  return tools.filter(
    tool => !LOOKUP_TOOLS.includes(tool) && !BOOKKEEPING.includes(tool)
  );
}

export interface Claims {
  /** Tools the answer says were called that didn't run in the turn. */
  unbacked: string[];
  /** Whether the answer held a tool call written as text. */
  markup: boolean;
  /** The answer without copied records and tool-call markup. */
  text: string;
}

/**
 * The claims in `text`, an answer of a turn in which the tools in `ran` ran
 * without error. `tools` are the tools the worker has, `shown` the prompt it
 * answered: an office note quoted from it as it was tells of an earlier turn,
 * so it is taken out but claims nothing.
 */
export function checkClaims(
  text: string,
  tools: readonly string[],
  ran: ReadonlySet<string>,
  shown = ''
): Claims {
  const copies = [...RECORDS, MARKUP].flatMap(pattern => [
    ...text.matchAll(pattern),
  ]);
  const markup = copies.some(([copy]) => copy.includes('tool_call>'));
  const claiming = copies.filter(
    ([copy]) => !(copy.startsWith('[Office record]') && shown.includes(copy))
  );
  const claimed = actionsOf(tools).filter(
    tool =>
      new RegExp(`\\b${tool}${CALL_ARGUMENT}`).test(text) ||
      claiming.some(([copy]) => new RegExp(`\\b${tool}\\b`).test(copy))
  );
  let cleaned = text;
  for (const pattern of [...RECORDS, MARKUP]) {
    cleaned = cleaned.replace(pattern, '');
  }
  return {
    unbacked: claimed.filter(tool => !ran.has(tool)),
    markup,
    text:
      copies.length === 0 ? text : cleaned.replace(/\n{3,}/g, '\n\n').trim(),
  };
}

/** Of the calls that were lost inside another, those worth asking for. */
export function lostActions(
  lost: ReadonlySet<string>,
  tools: readonly string[]
): string[] {
  return actionsOf(tools).filter(tool => lost.has(tool));
}

/** The note for calls that were written inside another call. */
export function lostNote(tools: readonly string[]): string {
  const [them, they] = tools.length === 1 ? ['it', 'it'] : ['them', 'they'];
  return `You wrote a call of ${tools.join(' and ')} inside the arguments of another call, so ${they} did not run. Call ${them} now if you still mean to.`;
}

/** Whether the answer claims something no call backs. */
export function claimsTooMuch(claims: Claims): boolean {
  return claims.unbacked.length > 0 || claims.markup;
}

/** The note for an answer that claims calls that didn't run. */
export function claimNote(claims: Claims): string {
  if (claims.unbacked.length === 0) {
    return 'Your answer held a tool call written as text, and it did not run. Call the tool itself now if you meant to.';
  }
  const names = claims.unbacked.join(' and ');
  const them = claims.unbacked.length === 1 ? 'it' : 'them';
  return `Your answer says you called ${names}, but ${them === 'it' ? 'it' : 'they'} did not run in this turn: writing a call does nothing, only calling the tool does. Call ${them} now if you meant to.`;
}

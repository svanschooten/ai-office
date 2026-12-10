/**
 * What an answer claims to have done that no tool call did. A small model
 * copies the office's record of a turn into its own answer, or writes a call
 * the backend couldn't parse as text, and then ends its turn believing it
 * acted. Such copies are taken out of the answer, and a claim that no call
 * backs gets one note asking for the call itself.
 */
import { LOOKUP_TOOLS } from '../lookup-filter';

/** Tools that only keep the turn's books; claiming them changes nothing. */
const BOOKKEEPING: readonly string[] = ['mark_handled'];

/**
 * The office's records of a turn, as an answer may copy them: the line the
 * answer once ended with, and the note the office opens a prompt with.
 */
const RECORDS = [/\(Done in this turn: [^\n]*\)/g, /\[Office record\][^\n]*/g];

/** A tool call the backend couldn't parse comes back as text. */
const MARKUP = /<tool_call>[\s\S]*?<\/tool_call>|<\/?tool_call>/g;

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
 * without error. `tools` are the tools the worker has.
 */
export function checkClaims(
  text: string,
  tools: readonly string[],
  ran: ReadonlySet<string>
): Claims {
  const copies = [...RECORDS, MARKUP].flatMap(pattern => [
    ...text.matchAll(pattern),
  ]);
  const markup = copies.some(([copy]) => copy.includes('tool_call>'));
  const actions = tools.filter(
    tool => !LOOKUP_TOOLS.includes(tool) && !BOOKKEEPING.includes(tool)
  );
  const claimed = actions.filter(
    tool =>
      new RegExp(`\\b${tool}\\(`).test(text) ||
      copies.some(([copy]) => new RegExp(`\\b${tool}\\b`).test(copy))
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

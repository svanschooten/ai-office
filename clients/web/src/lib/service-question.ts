/** The answer to a question of a service, as typed and as sent. Pure. */
import type { ServiceQuestion } from '@svanschooten/ai-office-contract';
import { visibleLine } from './connections';

export type QuestionField = ServiceQuestion['fields'][number];
export type Value = string | number | boolean | string[];
/** By the name of the field; a yes or no is 'yes', 'no' or ''. */
export type Typed = Record<string, string | string[]>;

/** Fields by number, as a service may give one any name, `__proto__` too. */
export const keyOf = (index: number) => `f${index}`;

/** The form as it opens: with what the service suggests, and never a yes it didn't. */
export const typedOf = (fields: readonly QuestionField[]): Typed =>
  Object.fromEntries(
    fields.map(({ kind, usual }, i) => {
      const start =
        kind === 'choices'
          ? Array.isArray(usual) ? [...usual] : []
          : usual === undefined || Array.isArray(usual) ? '' : typeof usual === 'boolean' ? (usual ? 'yes' : 'no') : String(usual);
      return [keyOf(i), start];
    })
  );

/** What goes to the service, less what was left empty; or what is still wrong. */
export function valuesOf(fields: readonly QuestionField[], typed: Typed): { values: Record<string, Value> } | { problem: string } {
  const values: [string, Value][] = [];
  for (const [i, { name, label, kind, required }] of fields.entries()) {
    const given = typed[keyOf(i)] ?? '';
    if (given.length === 0) {
      if (required) return { problem: `Fill in “${visibleLine(label)}”.` };
    } else if (Array.isArray(given)) {
      values.push([name, given]);
    } else if (kind === 'number') {
      const number = Number(given);
      if (given.trim() === '' || !Number.isFinite(number)) return { problem: `“${visibleLine(label)}” takes a number.` };
      values.push([name, number]);
    } else {
      values.push([name, kind === 'yes-no' ? given === 'yes' : given]);
    }
  }
  return { values: Object.fromEntries(values) };
}

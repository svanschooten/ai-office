/**
 * The sign-off below a commit's message (ADR-035): a template of lines with
 * variables. Pure.
 */

/** What a template may name, and what each says. */
export const SIGN_OFF_VARIABLES = {
  'project.id': "The project's id",
  'project.name': "The project's name",
  'routine.name': 'The routine that started it, if one did',
  tasks: 'The tasks that were done since the commit before',
  workers: 'Who worked on it, with their positions',
  models: 'The models that were used',
  checks: "How the tasks' checks went",
  'approved.by': 'You: the author of the commit',
  'office.version': 'The version of AI.Office',
  date: 'The day of the commit',
  tokens: 'The tokens the project used',
  cost: 'What the project cost, in US dollars, as estimated',
} as const;
export type SignOffVariable = keyof typeof SIGN_OFF_VARIABLES;

export const DEFAULT_SIGN_OFF = `Assisted-by: AI.Office {{office.version}} ({{models}})
Office-Project: {{project.name}}
Office-Tasks: {{tasks}}
Office-Workers: {{workers}}`;

const VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** The names in a template that are no variable. */
export const unknownVariables = (template: string): string[] =>
  [...template.matchAll(VARIABLE)]
    .map(([, name]) => name!)
    .filter(name => !Object.hasOwn(SIGN_OFF_VARIABLES, name));

/** One line of text, as a trailer is: a name can hold anything. */
export const oneLine = (text: string): string =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .trim();

/** The sign-off; a line whose variables are all empty is left out. */
export function signOff(
  template: string,
  values: Partial<Record<SignOffVariable, string>>
): string {
  return template
    .split(/\r?\n/)
    .flatMap(line => {
      const used = [...line.matchAll(VARIABLE)].map(([, name]) =>
        oneLine(values[name as SignOffVariable] ?? '')
      );
      if (used.length > 0 && used.every(value => value === '')) return [];
      let next = 0;
      return [line.replace(VARIABLE, () => used[next++]!).trimEnd()];
    })
    .join('\n')
    .trim();
}

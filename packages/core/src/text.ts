/** The text, or undefined when it is empty: `nonEmpty(name) ?? id`. */
export function nonEmpty(value: string | null | undefined): string | undefined {
  return value === null || value === '' ? undefined : value;
}

/** The text as a Markdown quote: none of its lines can pass for our own. */
export function quoted(text: string): string {
  return text
    .trim()
    .split('\n')
    .map(line => (line === '' ? '>' : `> ${line}`))
    .join('\n');
}

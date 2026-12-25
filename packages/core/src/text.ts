/** The text, or undefined when it is empty: `nonEmpty(name) ?? id`. */
export function nonEmpty(value: string | null | undefined): string | undefined {
  return value === null || value === '' ? undefined : value;
}

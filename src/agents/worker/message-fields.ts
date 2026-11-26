import { z } from 'zod';

/**
 * The input of a tool that sends a templated message: one text argument per
 * field of the template, after `first`.
 */
export function fieldsSchema(
  fields: readonly string[],
  descriptions: Readonly<Record<string, string>>,
  first: Record<string, z.ZodType<string>> = {}
) {
  const shape: Record<string, z.ZodType<string | undefined>> = { ...first };
  for (const field of fields) {
    const description = descriptions[field];
    // Fields the office knows are asked for; added ones are optional
    shape[field] =
      description === undefined
        ? z.string().optional()
        : z.string().describe(description);
  }
  return z.object(shape);
}

/** A tool's input as trimmed text by field. */
export function textFields(input: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(input as Record<string, unknown>)
      .filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string'
      )
      .map(([key, value]) => [key, value.trim()])
  );
}

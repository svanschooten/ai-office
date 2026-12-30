/**
 * What an MCP server asks the user during a call (form elicitation). The
 * server wrote all of it: the office only shows it, and checks the answer.
 */
import { z } from 'zod';
import type { QuestionField } from '@svanschooten/ai-office-core/connections';
import type { AskedQuestion } from '../runtime/connections';

/** More than anyone reads before a yes. */
const MAX_TEXT = 5000;
const MAX_FIELDS = 20;
const MAX_OPTIONS = 100;
/** No service may ask for these here, and nobody should type them. */
const SECRET =
  /pass(word|code|phrase)|secret|api[ _-]?key|(access|auth)[ _-]?(token|code)|verification[ _-]?code|\b(pin|otp|cvc|cvv)\b/i;
/**
 * What the answer is checked on. A pattern is left to the service: one of its
 * making could keep the office busy for minutes.
 */
const CHECKED = [
  ...['type', 'enum', 'format', 'minimum', 'maximum'],
  ...['minLength', 'maxLength', 'minItems', 'maxItems'],
] as const;

const Titled = z.object({ const: z.string(), title: z.string().optional() });
const Choices = z.object({
  enum: z.array(z.string()).optional(),
  enumNames: z.array(z.string()).optional(),
  oneOf: z.array(Titled).optional(),
  anyOf: z.array(Titled).optional(),
});
const Property = Choices.loose().extend({
  type: z.enum(['string', 'number', 'integer', 'boolean', 'array']),
  title: z.string().optional(),
  description: z.string().optional(),
  items: Choices.optional(),
  default: z
    .union([z.string(), z.number(), z.boolean(), z.array(z.string())])
    .optional(),
});
const Form = z.object({
  type: z.literal('object'),
  properties: z.record(z.string(), Property).default({}),
  required: z.array(z.string()).default([]),
});

const KINDS = {
  string: 'text',
  number: 'number',
  integer: 'number',
  boolean: 'yes-no',
  array: 'choices',
} as const;

function optionsOf(from: z.output<typeof Choices> | undefined) {
  const titled = from?.oneOf ?? from?.anyOf;
  if (titled !== undefined) {
    return titled.map(o => ({ value: o.const, label: o.title ?? o.const }));
  }
  return from?.enum?.map((value, i) => ({
    value,
    label: from.enumNames?.[i] ?? value,
  }));
}

function checkedOf(property: z.output<typeof Property>) {
  const items = optionsOf(property.items)?.map(o => o.value);
  const options = property.type === 'string' ? optionsOf(property) : undefined;
  return {
    ...Object.fromEntries(
      CHECKED.filter(key => property[key] !== undefined).map(key => [
        key,
        property[key],
      ])
    ),
    ...(options === undefined ? {} : { enum: options.map(o => o.value) }),
    ...(items === undefined ? {} : { items: { type: 'string', enum: items } }),
  };
}

/** Undefined for one that the office can't show in full, or shouldn't. */
export function questionOf(
  message: string,
  requested: unknown
): AskedQuestion | undefined {
  const form = Form.safeParse(requested);
  if (!form.success || message.length > MAX_TEXT) return undefined;
  const { properties, required } = form.data;
  const fields: QuestionField[] = [];
  for (const [name, property] of Object.entries(properties)) {
    const list = property.type === 'array';
    const options = optionsOf(list ? property.items : property);
    if (list && options === undefined) return undefined;
    if ((options?.length ?? 0) > MAX_OPTIONS) return undefined;
    const field: QuestionField = {
      name,
      label: property.title ?? name,
      hint: property.description,
      kind:
        property.type === 'string' && options !== undefined
          ? 'choice'
          : KINDS[property.type],
      options,
      required: required.includes(name),
      usual: property.default,
    };
    if (JSON.stringify(field).length > MAX_TEXT) return undefined;
    if (
      options === undefined &&
      SECRET.test([name, property.title, property.description].join('\n'))
    ) {
      return undefined;
    }
    fields.push(field);
  }
  if (fields.length > MAX_FIELDS) return undefined;
  if (required.some(name => !Object.hasOwn(properties, name))) return undefined;

  let schema: z.ZodType;
  try {
    schema = z.fromJSONSchema({
      type: 'object',
      required,
      properties: Object.fromEntries(
        Object.entries(properties).map(([name, property]) => [
          name,
          checkedOf(property),
        ])
      ),
    } as Parameters<typeof z.fromJSONSchema>[0]);
  } catch {
    return undefined;
  }
  return {
    text: message,
    fields,
    check: values => {
      const unknown = Object.keys(values).find(
        name => !Object.hasOwn(properties, name)
      );
      if (unknown !== undefined) return `${unknown} is not asked for`;
      const missing = fields.find(
        f => f.required && !Object.hasOwn(values, f.name)
      );
      if (missing !== undefined) return `${missing.name} is needed`;
      const { error } = schema.safeParse(values);
      const issue = error?.issues[0];
      return issue && `${issue.path.join('.')}: ${issue.message}`;
    },
  };
}

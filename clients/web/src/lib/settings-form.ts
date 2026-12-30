import type { InjectionKey } from 'vue';

/**
 * The settings form, read from the daemon's JSON Schema of `config.yaml`:
 * what kind of field each setting is, and the change to send as a JSON
 * merge patch (`null` removes a key).
 */

export interface JsonSchema {
  type?: string | string[] | undefined;
  enum?: unknown[] | undefined;
  properties?: Record<string, JsonSchema> | undefined;
  additionalProperties?: JsonSchema | boolean | undefined;
  items?: JsonSchema | undefined;
  anyOf?: JsonSchema[] | undefined;
  oneOf?: JsonSchema[] | undefined;
  $ref?: string | undefined;
  default?: unknown;
  description?: string | undefined;
  /** Offered as choices of a text, besides your own. */
  examples?: unknown[] | undefined;
  /** What a list can hold, with more to say about each than an `enum` has. */
  'x-options'?: Option[] | undefined;
  /** A text of many lines. */
  'x-multiline'?: boolean | undefined;
  /** What a notification of this kind says. */
  'x-example'?: string | undefined;
  /** Not worth a field. */
  'x-hidden'?: boolean | undefined;
  /**
   * A text that names a backend, or a model of the one in `x-backend`; or a
   * list of playbooks.
   */
  'x-pick'?: string | undefined;
  /** The field beside it that holds the backend. */
  'x-backend'?: string | undefined;
  /** One of these values, or something of your own. */
  'x-choices'?: Choices | undefined;
  /** What to call each value of an `enum`. */
  'x-labels'?: Record<string, string> | undefined;
  minimum?: number | undefined;
  exclusiveMinimum?: number | undefined;
  maximum?: number | undefined;
}

export interface Choices {
  options: { value: unknown; label: string }[];
  /** What to call a value of your own, where there can be one: a list, or `fields`. */
  own?: string | undefined;
  /** The parts it has, by name, and what they are. */
  fields?: Record<string, string> | undefined;
}

/** Something a list can hold. */
export interface Option {
  value: string;
  description?: string | undefined;
  group?: string | undefined;
  /** When it comes without being listed, such as `always`. */
  granted?: string | undefined;
}

export type FieldKind =
  | { kind: 'group'; fields: Record<string, JsonSchema> }
  | { kind: 'boolean' }
  | { kind: 'number'; integer: boolean; min?: number | undefined; max?: number | undefined }
  | { kind: 'choice'; options: string[]; labels?: Record<string, string> | undefined }
  | { kind: 'text' }
  | { kind: 'long' }
  | { kind: 'list' }
  /** A list of known values. */
  | { kind: 'options'; options: Option[] }
  | { kind: 'playbooks' }
  | { kind: 'choices'; choices: Choices }
  /** A list of objects. */
  | { kind: 'rows'; fields: Record<string, JsonSchema> }
  /** A map: edited as JSON. */
  | { kind: 'json' };

/** The schema with `$ref`s and "or null" taken away. */
export function resolve(
  schema: JsonSchema,
  definitions: Record<string, JsonSchema> = {}
): JsonSchema {
  let current = schema;
  for (let i = 0; i < 10; i++) {
    if (current.$ref !== undefined) {
      const name = current.$ref.split('/').pop() ?? '';
      current = definitions[name] ?? {};
      continue;
    }
    const options = current.anyOf ?? current.oneOf;
    if (options !== undefined) {
      const real = options.filter(o => o.type !== 'null');
      if (real.length === 1) {
        current = { ...real[0], default: current.default ?? real[0]!.default };
        continue;
      }
    }
    if (Array.isArray(current.type)) {
      const types = current.type.filter(t => t !== 'null');
      if (types.length === 1) {
        current = { ...current, type: types[0] };
        continue;
      }
    }
    return current;
  }
  return current;
}

/** How a setting is edited. */
export function fieldKind(
  schema: JsonSchema,
  definitions: Record<string, JsonSchema> = {}
): FieldKind {
  const s = resolve(schema, definitions);
  const choices = schema['x-choices'] ?? s['x-choices'];
  if (choices !== undefined) return { kind: 'choices', choices };
  if (s.enum !== undefined && s.enum.every(v => typeof v === 'string')) {
    return { kind: 'choice', options: s.enum as string[], ...(s['x-labels'] && { labels: s['x-labels'] }) };
  }
  switch (s.type) {
    case 'boolean':
      return { kind: 'boolean' };
    case 'integer':
    case 'number':
      return {
        kind: 'number',
        integer: s.type === 'integer',
        min:
          s.exclusiveMinimum !== undefined
            ? s.exclusiveMinimum + (s.type === 'integer' ? 1 : 0)
            : s.minimum !== undefined && s.minimum > -1e15
              ? s.minimum
              : undefined,
        max: s.maximum !== undefined && s.maximum < 1e15 ? s.maximum : undefined,
      };
    case 'string':
      return { kind: s['x-multiline'] === true ? 'long' : 'text' };
    case 'array': {
      if (s['x-pick'] === 'playbook') return { kind: 'playbooks' };
      const items = resolve(s.items ?? {}, definitions);
      const options = s['x-options'] ?? items.enum?.map(v => ({ value: String(v) }));
      if (options !== undefined) return { kind: 'options', options };
      if (items.type === 'object' && items.properties !== undefined) {
        return { kind: 'rows', fields: items.properties };
      }
      return items.type === 'string' ? { kind: 'list' } : { kind: 'json' };
    }
    case 'object':
      return s.properties !== undefined &&
        Object.keys(s.properties).length > 0
        ? { kind: 'group', fields: s.properties }
        : { kind: 'json' };
    default:
      return { kind: 'json' };
  }
}

/** The fields a form shows. */
export function shownFields(fields: Record<string, JsonSchema>): Record<string, JsonSchema> {
  return Object.fromEntries(Object.entries(fields).filter(([, s]) => s['x-hidden'] !== true));
}

/** `max_total_workers` → "Max total workers". */
export function humanize(key: string): string {
  const words = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The JSON merge patch (RFC 7386) that turns `before` into `after`, or
 * undefined when nothing changed. A key that is gone becomes `null`.
 */
export function mergePatch(before: unknown, after: unknown): unknown {
  if (isObject(before) && isObject(after)) {
    const patch: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (!(key in after) || after[key] === undefined) {
        if (key in before && before[key] !== undefined) patch[key] = null;
        continue;
      }
      const inner = mergePatch(before[key], after[key]);
      if (inner !== undefined) patch[key] = inner;
    }
    return Object.keys(patch).length === 0 ? undefined : patch;
  }
  return JSON.stringify(before) === JSON.stringify(after) ? undefined : after;
}

/**
 * Apply a JSON merge patch (RFC 7386) to a copy of `target`: `null` removes
 * a key, objects merge, anything else replaces.
 */
export function applyMergePatch(target: unknown, patch: unknown): unknown {
  if (!isObject(patch)) return patch;
  const result: Record<string, unknown> = isObject(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else result[key] = applyMergePatch(result[key], value);
  }
  return result;
}

/**
 * The text (a list or JSON) that doesn't parse yet, by the path of its field:
 * the draft still holds the last valid value, so the page won't save.
 */
export const TEXT_ERRORS: InjectionKey<Map<string, string>> = Symbol('settings text errors');

/** The dotted paths a patch changes, e.g. `turns.max_attempts`. */
export function changedPaths(patch: unknown, prefix = ''): string[] {
  if (!isObject(patch)) return prefix === '' ? [] : [prefix];
  return Object.entries(patch).flatMap(([key, value]) =>
    changedPaths(value, prefix === '' ? key : `${prefix}.${key}`)
  );
}

/** Whether `path` is `key` or lies under it. */
export function under(path: string, keys: readonly string[]): string | undefined {
  return keys.find(key => path === key || path.startsWith(`${key}.`));
}

/** The value without objects that hold nothing, which say nothing. */
export function prune(value: unknown): unknown {
  if (!isObject(value)) return value;
  const kept: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    const next = prune(inner);
    if (next === undefined) continue;
    if (isObject(next) && Object.keys(next).length === 0) continue;
    kept[key] = next;
  }
  return kept;
}

/**
 * What a client may see and change of `config.yaml` (ADR-027).
 */

import { record, strictObject, ZodObject, ZodRecord, type z } from 'zod';
import { canonicalJson } from '../events';
import { GlobalConfigSchema } from './schemas';

/**
 * Settings only the file can change: the path of the file with names, which a
 * client edits as a list instead (`/settings/names`). What opens the office
 * further a client can change once the user agrees (settings-guard.ts in the
 * daemon), and new `server` settings are on trial (server-trial.ts).
 */
export const FILE_ONLY_SETTINGS = ['names_file'] as const;

/**
 * Whether a client may name this as `embedding_model`: `hash` or a Hugging
 * Face `owner/name`. A folder is only taken from the ones in the home's
 * `models/` (local-models.ts), as workers can write elsewhere. The pattern is
 * the one Transformers.js takes for a name; anything else it would read as a
 * path from the daemon's working folder.
 */
export function isClientEmbeddingModel(model: string): boolean {
  return (
    model === 'hash' ||
    (/^\b[\w\-.]+\b\/\b[\w\-.]{1,96}\b$/.test(model) &&
      !model.includes('..') &&
      !model.includes('--') &&
      !model.endsWith('.git') &&
      !model.endsWith('.ipynb'))
  );
}

/** Shown in place of a value a client may not read. */
export const HIDDEN = '[hidden]';

interface ZodInternals {
  _zod: {
    def: {
      type: string;
      innerType?: ZodInternals;
      shape?: Record<string, ZodInternals>;
      /** Of a record. */
      valueType?: ZodInternals;
      /** Of an array. */
      element?: ZodInternals;
    };
  };
}

/** The schema under `optional`, `default`, `prefault` and `nullable`. */
function unwrap(schema: ZodInternals): ZodInternals {
  let current = schema;
  while (current._zod.def.innerType !== undefined) {
    current = current._zod.def.innerType;
  }
  return current;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The keys of a change that are not settings, e.g. `scheduler.max_paralel`.
 * The schema itself drops unknown keys, so without this check a typo would
 * be saved and do nothing.
 */
export function unknownSettings(
  patch: Record<string, unknown>,
  schema: z.ZodType = GlobalConfigSchema
): string[] {
  const walk = (node: ZodInternals, value: unknown, at: string): string[] => {
    const { shape, valueType, element } = unwrap(node)._zod.def;
    if (typeof value !== 'object' || value === null) return [];
    return Object.entries(value).flatMap(([key, child]) => {
      const name = at === '' ? key : `${at}.${key}`;
      if (shape !== undefined) {
        // Not one of what every object has, such as `constructor`
        return Object.hasOwn(shape, key)
          ? walk(shape[key]!, child, name)
          : [name];
      }
      const each = valueType ?? element;
      return each === undefined ? [] : walk(each, child, name);
    });
  };
  return walk(schema as unknown as ZodInternals, patch, '');
}

/**
 * A change to the settings, as a schema: every key optional, `null` to
 * remove it, no key that is not a setting, no default filled in.
 */
export function settingsPatchSchema(
  schema: z.ZodType = GlobalConfigSchema
): z.ZodType<Record<string, unknown>> {
  const patchOf = (node: z.ZodType): z.ZodType => {
    const inner = unwrap(
      node as unknown as ZodInternals
    ) as unknown as z.ZodType;
    // One entry of a record can be removed with `null` too
    if (inner instanceof ZodRecord) {
      return record(
        inner.keyType as z.ZodString,
        patchOf(inner.valueType as z.ZodType).nullable()
      );
    }
    if (!(inner instanceof ZodObject)) return inner;
    const shape = inner.shape as Record<string, z.ZodType>;
    return strictObject(
      Object.fromEntries(
        Object.entries(shape).map(([key, field]) => [
          key,
          patchOf(field).nullable().optional(),
        ])
      )
    );
  };
  return patchOf(schema) as z.ZodType<Record<string, unknown>>;
}

function valueAt(data: unknown, dotted: string): unknown {
  let current = data;
  for (const key of dotted.split('.')) {
    if (!isPlainObject(current)) return undefined;
    current = current[key];
  }
  return current;
}

/** The file-only settings that differ between two versions of the file. */
export function fileOnlyChanges(before: unknown, after: unknown): string[] {
  return FILE_ONLY_SETTINGS.filter(
    key =>
      canonicalJson(valueAt(before, key) ?? null) !==
      canonicalJson(valueAt(after, key) ?? null)
  );
}

/**
 * The change without the values a client was shown as hidden, so sending
 * back what `GET` showed leaves them as they are.
 */
export function withoutHidden(
  patch: Record<string, unknown>
): Record<string, unknown> {
  const execution = patch['execution'];
  if (!isPlainObject(execution) || !isPlainObject(execution['env'])) {
    return patch;
  }
  const env = Object.fromEntries(
    Object.entries(execution['env']).filter(([, value]) => value !== HIDDEN)
  );
  return { ...patch, execution: { ...execution, env } };
}

/** The settings with the sandbox's environment values hidden. */
export function redactSettings<T extends { execution: { env: object } }>(
  settings: T
): T {
  const env = Object.fromEntries(
    Object.keys(settings.execution.env).map(name => [name, HIDDEN])
  );
  return { ...settings, execution: { ...settings.execution, env } };
}

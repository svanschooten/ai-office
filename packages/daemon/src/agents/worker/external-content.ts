/**
 * Marking text from outside the office (ADR-024). A file, a web page or a
 * program's output can hold text that reads like an instruction. Each such
 * text a tool returns is wrapped as `<external source="web" ref="…">…</external>`,
 * so the model can tell material to work with from what it was told to do.
 *
 * A mitigation, not a boundary: the sandbox, the tool allowlist and the
 * approvals still bound what a model that is steered anyway can do.
 */
import type { ExternalSource } from '@ai-office/core/tool-catalog';

/** The arguments that name what a result came from, in order. */
const REF_ARGUMENTS = ['path', 'url', 'query', 'command'] as const;

/** Most of a ref that is kept; a query or a URL can be long. */
const MAX_REF = 80;

/**
 * An opening or closing `external` tag inside content, however it is spelt:
 * any case, with spaces after `<` or `/`. Its `<` is escaped, so content
 * can't close the wrapper, or open one that looks like the office's.
 */
const TAG = /<(\s*\/?\s*external)/gi;

/** Content with every `external` tag in it made harmless. */
export function escapeExternal(text: string): string {
  return text.replace(TAG, '&lt;$1');
}

/** A value fit for an attribute: one line, no quotes, no tags, clipped. */
function attribute(value: string): string {
  const flat = value.replace(/\s+/g, ' ').replace(/["<>]/g, "'").trim();
  return flat.length <= MAX_REF ? flat : `${flat.slice(0, MAX_REF - 1)}…`;
}

/** What a call's result came from: the first of its naming arguments. */
export function refOf(args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  for (const name of REF_ARGUMENTS) {
    const value = (args as Record<string, unknown>)[name];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return undefined;
}

/** One text, escaped and wrapped. */
export function wrapExternal(
  text: string,
  source: ExternalSource,
  ref?: string
): string {
  const refAttribute = ref === undefined ? '' : ` ref="${attribute(ref)}"`;
  return `<external source="${source}"${refAttribute}>${escapeExternal(text)}</external>`;
}

/**
 * A tool's result with each non-empty text in it wrapped; numbers,
 * booleans and the shape stay, so the result still fits the tool's output
 * schema. A text in a list is wrapped without the ref, which the list's
 * neighbours share. An error the framework returns in place of a result
 * (`error: true`) is the office's own and is left as it is.
 */
export function markExternal(
  result: unknown,
  source: ExternalSource,
  ref?: string
): unknown {
  if (isFrameworkError(result)) return result;
  return mark(result, source, ref);
}

function mark(
  value: unknown,
  source: ExternalSource,
  ref: string | undefined
): unknown {
  if (typeof value === 'string') {
    return value === '' ? value : wrapExternal(value, source, ref);
  }
  if (Array.isArray(value)) {
    return value.map(item => mark(item, source, undefined));
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, mark(item, source, ref)])
    );
  }
  return value;
}

function isFrameworkError(value: unknown): boolean {
  return isPlainObject(value) && value['error'] === true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Marking text from outside the office (ADR-024). A file, a web page or a
 * program's output can hold text that reads like an instruction. Each such
 * text a tool returns is wrapped as
 * `<external id="k3j9x2a7" source="web" ref="…">…</external id="k3j9x2a7">`,
 * so the model can tell material to work with from what it was told to do.
 *
 * The id is random and new for each result, and only a closing tag with
 * that id ends the block. Text inside can't guess it, so the text is given
 * as it is, without escaping: a file read and written back stays the same.
 *
 * A mitigation, not a boundary: the sandbox, the tool allowlist and the
 * approvals still bound what a model that is steered anyway can do.
 */
import { randomBytes } from 'crypto';
import type { ExternalSource } from './tool-catalog';

/**
 * Where a marked text comes from: a tool's kind of outside text, or
 * `worker` for what a worker wrote to another, such as a message or a
 * hand-in note.
 */
export type MarkSource = ExternalSource | 'worker';

/** The arguments that name what a result came from, in order. */
const REF_ARGUMENTS = ['path', 'url', 'query', 'command'] as const;

/**
 * Fields that hold a name the model passes on to another tool: a path, a
 * file or a URL. They are left bare, as a tag around them would be copied
 * into the next call.
 */
const NAME_FIELDS: ReadonlySet<string> = new Set([
  'path',
  'file',
  'files',
  'url',
]);

/** Most of a ref that is kept; a query or a URL can be long. */
const MAX_REF = 80;

/** A new id for the tags around one result. */
export function newMarkId(): string {
  return randomBytes(6).toString('hex');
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

/** One text, wrapped; the id is never one the text holds. */
export function wrapExternal(
  text: string,
  source: MarkSource,
  ref?: string,
  id: string = newMarkId()
): string {
  let mark = id;
  while (text.includes(mark)) mark = newMarkId();
  const refAttribute = ref === undefined ? '' : ` ref="${attribute(ref)}"`;
  return `<external id="${mark}" source="${source}"${refAttribute}>${text}</external id="${mark}">`;
}

/**
 * A tool's result with each non-empty text in it wrapped, all with the same
 * id; numbers, booleans, names (see `NAME_FIELDS`) and the shape stay. A
 * text in a list is wrapped without the ref, which the list's neighbours
 * share. An error the framework returns in place of a result
 * (`error: true`) is the office's own and is left as it is.
 */
export function markExternal(
  result: unknown,
  source: ExternalSource,
  ref?: string,
  id: string = newMarkId()
): unknown {
  if (isFrameworkError(result)) return result;
  return mark(result, source, ref, id);
}

function mark(
  value: unknown,
  source: ExternalSource,
  ref: string | undefined,
  id: string
): unknown {
  if (typeof value === 'string') {
    return value === '' ? value : wrapExternal(value, source, ref, id);
  }
  if (Array.isArray(value)) {
    return value.map(item => mark(item, source, undefined, id));
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        NAME_FIELDS.has(key) ? item : mark(item, source, ref, id),
      ])
    );
  }
  return value;
}

/**
 * Text with the tags of the given ids taken out: a model that copies what
 * a tool gave it, tags and all, into a file or the next call passes on
 * only the text. Tags with any other id stay, as they are the text's own.
 */
export function unmarkExternal(text: string, ids: ReadonlySet<string>): string {
  if (ids.size === 0 || !text.includes('external')) return text;
  return text.replace(
    /<\/?external id="([0-9a-f]+)"[^>]*>/g,
    (tag, id: string) => (ids.has(id) ? '' : tag)
  );
}

function isFrameworkError(value: unknown): boolean {
  return isPlainObject(value) && value['error'] === true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

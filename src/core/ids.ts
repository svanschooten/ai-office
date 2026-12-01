import { randomUUID } from 'crypto';

/** A new unique id (UUID v4). Use this for every id; never build one by hand. */
export function newId(): string {
  return randomUUID();
}

/** How many leading characters of an id a model is shown. */
const SHORT = 8;

/**
 * The short form of an id that a model reads and writes back. A UUID is long
 * and costs tokens, and small models mistype its tail; its first characters
 * name it as well within one worker's mail.
 */
export function shortId(id: string): string {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(id) ? id.slice(0, SHORT) : id;
}

/**
 * Whether `ref`, as a model wrote it, means the id: the id itself, its short
 * form, or a longer string that starts with its short form (a mistyped full
 * id).
 */
export function refersTo(id: string, ref: string): boolean {
  const given = ref.trim().replace(/^#/, '').toLowerCase();
  if (given === id) return true;
  const short = shortId(id);
  return short !== id && given.length >= SHORT && given.startsWith(short);
}

/** The one id among `ids` that `ref` means, if exactly one. */
export function resolveRef(
  ids: Iterable<string>,
  ref: string
): string | undefined {
  const all = [...new Set(ids)];
  const given = ref.trim().replace(/^#/, '');
  const exact = all.find(id => id === given || id === given.toLowerCase());
  if (exact !== undefined) return exact;
  const matches = all.filter(id => refersTo(id, ref));
  return matches.length === 1 ? matches[0] : undefined;
}

import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

/**
 * What links with a hidden name, such as `.env`, led to in a project. Code in
 * the sandbox can remove such a link, so the office keeps this where code
 * can't change it. Only the user takes something out.
 */
export const HIDDEN_LINKS_FILE = '.ai-office/hidden.json';
const FILE = HIDDEN_LINKS_FILE;

/** Far more than anyone links; each one slows the start of a sandbox. */
const MAX_HIDDEN = 200;
const MAX_FILE_BYTES = 1024 * 1024;

export interface HiddenLink {
  /** Relative to the project, as `target`, with posix separators. */
  link: string;
  /** What the name of the link matched: another position may not hide that. */
  pattern: string;
  target: string;
}

/** Throws when the file is there and can't be read: then what is hidden isn't known. */
export function hiddenLinks(root: string): HiddenLink[] {
  const file = path.join(root, FILE);
  let said: unknown;
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat === undefined) return [];
    if (!stat.isFile()) throw new Error('it is no file');
    if (stat.size > MAX_FILE_BYTES) throw new Error('it is too large');
    said = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw unreadable((error as Error).message);
  }
  const good =
    Array.isArray(said) &&
    said.every(
      (one: Partial<HiddenLink> | null) =>
        typeof one?.link === 'string' &&
        typeof one.pattern === 'string' &&
        typeof one.target === 'string'
    );
  if (!good) throw unreadable('it is no list of link, pattern and target');
  return said as HiddenLink[];
}

function unreadable(why: string): Error {
  return new Error(
    `${FILE}, which says what stays hidden, can't be read (${why}). Mend it, or remove it if nothing in it has to stay hidden.`
  );
}

/** Add what isn't there yet. Gives all of them. */
export function rememberHiddenLinks(
  root: string,
  found: readonly HiddenLink[]
): HiddenLink[] {
  const known = hiddenLinks(root);
  const keyOf = (one: HiddenLink) => JSON.stringify([one.pattern, one.target]);
  const all = new Map(known.map(one => [keyOf(one), one]));
  const before = all.size;
  for (const one of found) {
    if (!all.has(keyOf(one))) all.set(keyOf(one), one);
  }
  if (all.size === before) return known;
  // Not saved: else the project would stay blocked once the links are gone
  if (all.size > MAX_HIDDEN) {
    throw new Error(
      `links with a hidden name, such as ${found[0]!.link}, lead to more than ${MAX_HIDDEN} places, with those that ${FILE} keeps hidden. Remove the links you don't need, and then what doesn't have to stay hidden from that file.`
    );
  }
  const list = [...all.values()];
  save(root, list);
  return list;
}

/** Take a file off the list. Gives what stays on it. */
export function forgetHiddenLink(root: string, target: string): HiddenLink[] {
  const known = hiddenLinks(root);
  const list = known.filter(one => one.target !== target);
  if (list.length < known.length) save(root, list);
  return list;
}

function save(root: string, list: readonly HiddenLink[]): void {
  const file = path.join(root, FILE);
  // A name that no worker can take first
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(list, null, 2)}\n`, {
      flag: 'wx',
    });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

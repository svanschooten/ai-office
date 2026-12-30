import * as fs from 'fs';
import * as path from 'path';

/**
 * What links with a hidden name, such as `.env`, led to in a project. Code in
 * the sandbox can remove such a link, so the office keeps this where code
 * can't change it. Only the user takes something out.
 */
const FILE = '.ai-office/hidden.json';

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
    if (fs.lstatSync(file, { throwIfNoEntry: false }) === undefined) return [];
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
  const added = found.filter(
    one =>
      !known.some(
        other => other.target === one.target && other.pattern === one.pattern
      )
  );
  if (added.length === 0) return known;
  const all = [...known, ...added];
  const file = path.join(root, FILE);
  fs.writeFileSync(`${file}.new`, `${JSON.stringify(all, null, 2)}\n`);
  fs.renameSync(`${file}.new`, file);
  return all;
}

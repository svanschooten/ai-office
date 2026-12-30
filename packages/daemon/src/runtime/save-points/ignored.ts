/**
 * What a change to a `.gitignore` hides. A worker can edit that file, and what
 * it names drops out of the comparison and the save points (ADR-029).
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { IgnoreChanges } from '@svanschooten/ai-office-core/save-points';
import { at, isOffices, isSecret, listOf, names, type Git } from './git';

const GITIGNORE = '.gitignore';
/** Git reads no rules from a larger file. */
const GIT_MAX_BYTES = 100 * 1024 * 1024;
/** Of a file with rules, and of all together: more isn't kept as text. */
const MAX_RULES_BYTES = 1024 * 1024;
const MAX_ALL_RULES_BYTES = 5 * MAX_RULES_BYTES;
/** Of each list; `count` says how many files there are. */
const MAX_LISTED = 100;
/** Enough to say that there are many. */
const MAX_COUNTED = 10_000;

const isRules = (file: string) => path.posix.basename(file) === GITIGNORE;

/** The `.gitignore` files of a moment, by path. */
export interface Rules {
  /** The saved files, which have most of them. */
  tree: string;
  /**
   * The text of those that ignore themselves, as tools write in a folder of
   * their own. They aren't saved with the files: going back would remove them,
   * and all that is in such a folder would be the project's. Those too large
   * to save are here, too.
   */
  own: Record<string, string>;
}

/**
 * The text of the `.gitignore` files among those that aren't saved. Of one that
 * is too large to keep there is a line without rules, which differs with the
 * text: a change to it shows all the same.
 */
export function ownRules(
  root: string,
  unsaved: readonly string[]
): Record<string, string> {
  const own: Record<string, string> = {};
  let room = MAX_ALL_RULES_BYTES;
  for (const file of unsaved.filter(isRules).sort()) {
    const full = path.join(root, file);
    try {
      const stats = at(full);
      if (stats?.isFile() !== true || stats.size > GIT_MAX_BYTES) continue;
      const text = fs.readFileSync(full);
      if (text.length > Math.min(room, MAX_RULES_BYTES)) {
        const hash = createHash('sha256').update(text).digest('hex');
        own[file] = `# Too large to keep: ${hash}\n`;
        continue;
      }
      room -= text.length;
      own[file] = text.toString('utf8');
    } catch {
      // One that can't be read says nothing to git either
    }
  }
  return own;
}

/** As git names the content of a file, to compare both kinds. */
const blobOf = (text: string) =>
  createHash('sha1')
    .update(`blob ${Buffer.byteLength(text)}\0`)
    .update(text)
    .digest('hex');

async function contents(git: Git, { tree, own }: Rules) {
  const found = new Map<string, string>();
  for (const line of names(await git(['ls-tree', '-r', '-z', tree]))) {
    const tab = line.indexOf('\t');
    const [mode, , id] = line.slice(0, tab).split(' ');
    const file = line.slice(tab + 1);
    // Git follows no link to rules
    if (isRules(file) && mode?.startsWith('100') === true) found.set(file, id!);
  }
  for (const [file, text] of Object.entries(own)) found.set(file, blobOf(text));
  return found;
}

/** The `.gitignore` files that differ, new and removed ones included. */
export async function changedRules(
  git: Git,
  then: Rules,
  now: Rules
): Promise<string[]> {
  const before = await contents(git, then);
  const after = await contents(git, now);
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter(file => before.get(file) !== after.get(file))
    .sort();
}

/**
 * The files that are ignored now and weren't by the rules of `then`, with the
 * `.gitignore` files that changed. Undefined when none did.
 * @param ignored What is ignored now; a folder ends with a slash
 * @param scratch A folder of the office, for the rules of then
 */
export async function ignoreChanges(
  git: Git,
  root: string,
  scratch: string,
  then: Rules,
  now: Rules,
  ignored: readonly string[]
): Promise<IgnoreChanges | undefined> {
  const changed = await changedRules(git, then, now);
  if (changed.length === 0) return undefined;
  const saved = new Set(names(await git(['ls-files', '-z'])));
  const { hidden, atLeast } = await withRules(git, scratch, then, async was =>
    newlyHidden(root, was, topmost(ignored), saved)
  );
  return {
    changed: changed.slice(0, MAX_LISTED),
    hidden: hidden.slice(0, MAX_LISTED),
    count: hidden.reduce((total, { files }) => total + files, 0),
    ...(atLeast ? { atLeast } : {}),
  };
}

/** Git names what is in some ignored folders, next to the folder. */
function topmost(ignored: readonly string[]): string[] {
  const folders = new Set(ignored.filter(file => file.endsWith('/')));
  return ignored.filter(file => {
    let end = file.indexOf('/');
    while (end !== -1 && end < file.length - 1) {
      if (folders.has(file.slice(0, end + 1))) return false;
      end = file.indexOf('/', end + 1);
    }
    return true;
  });
}

type Ignored = (paths: readonly string[]) => Promise<Set<string>>;

/** Ask what the rules of a moment ignore, in a folder with only those. */
async function withRules<T>(
  git: Git,
  scratch: string,
  { tree, own }: Rules,
  ask: (ignored: Ignored) => Promise<T>
): Promise<T> {
  const clear = () => fs.promises.rm(scratch, { recursive: true, force: true });
  await clear();
  try {
    const workTree = path.join(scratch, 'files');
    fs.mkdirSync(workTree, { recursive: true, mode: 0o700 });
    const other = { workTree, index: path.join(scratch, 'index') };
    const saved = [...(await contents(git, { tree, own: {} })).keys()];
    await git(['read-tree', tree], other);
    await git(['checkout-index', '-f', '-z', '--stdin'], {
      ...other,
      input: listOf(saved),
    });
    for (const [file, text] of Object.entries(own)) {
      const full = path.join(workTree, file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, text);
    }
    return await ask(async paths => {
      if (paths.length === 0) return new Set();
      for (const folder of paths.filter(file => file.endsWith('/'))) {
        try {
          // A rule can be for folders only
          fs.mkdirSync(path.join(workTree, folder), { recursive: true });
        } catch {
          // Such a file is in the way: it was no folder then
        }
      }
      const bare = new Map(paths.map(file => [file.replace(/\/$/, ''), file]));
      const found = await git(['check-ignore', '--no-index', '-z', '--stdin'], {
        ...other,
        input: listOf([...bare.keys()]),
        // For none
        exitCodes: [1],
      });
      return new Set(names(found).map(file => bare.get(file) ?? file));
    });
  } finally {
    await clear();
  }
}

/** Which of these files the rules of a moment ignore. */
export function ignoredBy(
  git: Git,
  scratch: string,
  rules: Rules,
  files: readonly string[]
): Promise<Set<string>> {
  return withRules(git, scratch, rules, ignored => ignored(files));
}

async function newlyHidden(
  root: string,
  was: Ignored,
  ignored: readonly string[],
  saved: ReadonlySet<string>
): Promise<Pick<IgnoreChanges, 'hidden' | 'atLeast'>> {
  // What a save point leaves out in any case isn't hidden by this
  const counts = (file: string) =>
    !saved.has(file) &&
    !isOffices(file) &&
    !isSecret(file) &&
    !/(^|\/)(node_modules|\.git)(\/|$)/i.test(file);
  const asked = ignored.filter(counts).slice(0, MAX_COUNTED);
  let atLeast = asked.length === MAX_COUNTED;
  const before = await was(asked);
  const perEntry = new Map<string, string[]>();
  let room = MAX_COUNTED;
  for (const entry of asked) {
    if (before.has(entry)) continue;
    const files: string[] = [];
    const folders = [entry];
    for (let next = folders.pop(); next !== undefined; next = folders.pop()) {
      if (room <= 0) {
        atLeast = true;
        break;
      }
      if (!next.endsWith('/')) {
        files.push(next);
        room--;
        continue;
      }
      const inside = await fs.promises
        .readdir(path.join(root, next), { withFileTypes: true })
        .catch(() => []);
      for (const found of inside) {
        const name = `${next}${found.name}${found.isDirectory() ? '/' : ''}`;
        if (counts(name)) folders.push(name);
      }
    }
    if (files.length > 0) perEntry.set(entry, files);
  }
  // The folder wasn't ignored then, but what is in it can have been
  const ignoredThen = await was([...perEntry.values()].flat());
  const hidden = [...perEntry]
    .map(([entry, files]) => ({
      path: entry,
      files: files.filter(file => !ignoredThen.has(file)).length,
    }))
    .filter(({ files }) => files > 0)
    .sort((a, b) => a.path.localeCompare(b.path));
  return atLeast ? { hidden, atLeast } : { hidden };
}

/**
 * Whether a folder's file system takes another spelling of a name for the same
 * file, as Windows drives (also `/mnt/c` in WSL) usually do. The sandbox
 * protects files by mounting over their names, which such a spelling goes past.
 */
import * as fs from 'fs';
import * as path from 'path';

/** What it means for a project, and what to do; for the user. */
export const CASE_INSENSITIVE_RISK =
  "is on a case-insensitive file system: code that agents run can read `.env` and change `.git` and `.ai-office` under another spelling, such as `.ENV`, where the sandbox doesn't protect them. Keep the project on a case-sensitive drive (in WSL the Linux side, such as your home folder, not /mnt/c), and keep no secrets in it";

/** How many names to ask about before giving up on a folder. */
const ATTEMPTS = 20;

/** ASCII letters only: every case-insensitive file system folds those. */
const otherSpelling = (name: string) =>
  name.replace(/[a-z]/gi, c =>
    c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()
  );

const identity = (file: string) =>
  fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });

/** What the entry `name` of `folder` tells; `names` are all its entries. */
function probe(
  folder: string,
  name: string,
  names: ReadonlySet<string>
): boolean | undefined {
  const other = otherSpelling(name);
  if (other === name) return undefined;
  // Both spellings are listed, so they are two entries, even if hard links
  if (names.has(other)) return false;
  try {
    const found = identity(path.join(folder, name));
    // Some file systems give no inode numbers
    if (found === undefined || found.ino === 0n) return undefined;
    const again = identity(path.join(folder, other));
    if (again === undefined) return false;
    return again.dev === found.dev && again.ino === found.ino
      ? true
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * For a folder with nothing to ask about: its own name in its parent. Not
 * across a mount, where the parent is on another file system.
 */
function probeOwnName(folder: string): boolean | undefined {
  const real = fs.realpathSync(folder);
  const parent = path.dirname(real);
  if (fs.statSync(real).dev !== fs.statSync(parent).dev) return undefined;
  return probe(parent, path.basename(real), new Set(fs.readdirSync(parent)));
}

/** Undefined when it can't be told. Writes nothing and never throws. */
export function isCaseInsensitive(folder: string): boolean | undefined {
  try {
    const names = new Set(fs.readdirSync(folder));
    let asked = 0;
    for (const name of names) {
      if (otherSpelling(name) === name) continue;
      const answer = probe(folder, name, names);
      if (answer !== undefined) return answer;
      if (++asked === ATTEMPTS) return undefined;
    }
    return asked === 0 ? probeOwnName(folder) : undefined;
  } catch {
    return undefined;
  }
}

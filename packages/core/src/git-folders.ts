import * as fs from 'fs';
import * as path from 'path';

/**
 * Which folders git uses for a `.git`. The sandbox and the file tools both go
 * by this, so that what one protects the other does too.
 */

/** Git's own files that name a folder hold one path. */
const MAX_GIT_FILE_BYTES = 64 * 1024;
const MAX_LINKS = 40;
const SEPARATOR = path.sep === '/' ? '/' : /[\\/]/;

export interface GitPlace {
  path: string;
  /** The links on the way there. */
  links: string[];
}

export function isInFolder(folder: string, target: string): boolean {
  const rel = path.relative(folder, target);
  return (
    rel === '' ||
    (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  );
}

function readSmallFile(file: string): string | undefined {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_GIT_FILE_BYTES) return undefined;
    return fs.readFileSync(file, 'utf8');
  } catch {
    // Not there, or out of reach: git can't follow it either
    return undefined;
  }
}

/** Where `target` leads from the folder `from`, also when nothing is there. */
function follow(from: string, target: string): GitPlace {
  let at = path.isAbsolute(target) ? path.parse(target).root : from;
  const parts = target.split(SEPARATOR);
  const links: string[] = [];
  while (parts.length > 0) {
    const part = parts.shift()!;
    if (part === '..') at = path.dirname(at);
    if (part === '' || part === '.' || part === '..') continue;
    const next = path.join(at, part);
    let link: string | undefined;
    try {
      link = fs.readlinkSync(next);
    } catch {
      // Not a link, or not there
    }
    if (link === undefined || links.length === MAX_LINKS) {
      at = next;
      continue;
    }
    links.push(next);
    if (path.isAbsolute(link)) at = path.parse(link).root;
    parts.unshift(...link.split(SEPARATOR));
  }
  return { path: at, links };
}

/**
 * The places git uses for `<folder>/.git`: that itself, or what it leads to as
 * a link; the folder that a file there names, as for a worktree or a
 * submodule; and the one with the hooks and settings, which `commondir` in a
 * git folder names. `folder` has no links in it.
 */
export function gitPlaces(folder: string, name = '.git'): GitPlace[] {
  const git = follow(folder, name);
  const places = [git];
  let used = git.path;
  const named = /^gitdir: ([^\r\n]+)/.exec(readSmallFile(used) ?? '')?.[1];
  if (named !== undefined) {
    // Git takes it from where the file is, not from where a link to it is
    const gitDir = follow(path.dirname(used), named);
    places.push(gitDir);
    used = gitDir.path;
  }
  const common = readSmallFile(path.join(used, 'commondir'))?.trimEnd();
  if (common !== undefined && common !== '') {
    places.push(follow(used, common));
  }
  return places;
}

/** Git takes a folder with these for a git folder, whatever its name. */
function isGitFolder(folder: string): boolean {
  const has = (name: string) => fs.existsSync(path.join(folder, name));
  return has('HEAD') && (has('commondir') || (has('objects') && has('refs')));
}

/**
 * Whether `target` is in a git folder in `root`: one that a `.git` above it
 * leads to, or one by the files in it. Not the work of a worktree that lies in
 * a git folder. Both paths have no links in them, and `target` is a file.
 */
export function isInGitFolder(root: string, target: string): boolean {
  /** The nearest folder above with a `.git`: the work is in there. */
  let work: string | undefined;
  for (
    let folder = path.dirname(target);
    isInFolder(root, folder);
    folder = path.dirname(folder)
  ) {
    if (work === undefined && isGitFolder(folder)) return true;
    const git = path.join(folder, '.git');
    if (fs.lstatSync(git, { throwIfNoEntry: false }) !== undefined) {
      work ??= folder;
      const near = work;
      const used = gitPlaces(folder).some(
        place =>
          isInFolder(place.path, target) &&
          (place.path === near || !isInFolder(place.path, near))
      );
      if (used) return true;
    }
    if (path.dirname(folder) === folder) break;
  }
  return false;
}

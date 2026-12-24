/**
 * Whether a folder reaches the office's own: asked of a new project's folder,
 * and of those projects already have.
 */
import * as fs from 'fs';
import * as path from 'path';

/** realpath of the nearest existing ancestor, plus the not-yet-existing rest. */
export function realpathLoose(p: string): string {
  const resolved = path.resolve(p);
  let existing = resolved;
  const rest: string[] = [];
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    rest.unshift(path.basename(existing));
    existing = parent;
  }
  return path.join(fs.realpathSync(existing), ...rest);
}

export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  // A folder may itself be named `..something`
  const up = rel === '..' || rel.startsWith(`..${path.sep}`);
  return rel === '' || (!up && !path.isAbsolute(rel));
}

/**
 * `isInside`, and also by the folder's identity: `/mnt/c/users` and
 * `/mnt/c/Users` can be one folder with two real paths.
 */
function atOrBelow(child: string, parent: string): boolean {
  if (isInside(child, parent)) return true;
  // A folder that can't be looked at (no access, a drive that dropped out) is
  // compared by its path alone: a project from before must not break what asks
  const identity = (p: string) => {
    try {
      return fs.statSync(p, { bigint: true, throwIfNoEntry: false });
    } catch {
      return undefined;
    }
  };
  const outer = identity(parent);
  // Some file systems give no inode numbers
  if (outer === undefined || outer.ino === 0n) return false;
  for (let at = child; ; at = path.dirname(at)) {
    const stats = identity(at);
    if (stats?.dev === outer.dev && stats.ino === outer.ino) return true;
    if (path.dirname(at) === at) return false;
  }
}

/** Whether one of two folders lies inside the other; not when they are one. */
export function areNested(a: string, b: string): boolean {
  const [first, second] = [realpathLoose(a), realpathLoose(b)];
  return atOrBelow(first, second) !== atOrBelow(second, first);
}

/**
 * Whether a project folder and a denied one overlap: a project around the
 * office's folder reaches its keys and settings as much as one inside it.
 */
export function dataFolderClash(
  folder: string,
  denied: readonly string[]
): 'inside' | 'around' | undefined {
  const real = realpathLoose(folder);
  if (denied.some(d => atOrBelow(real, realpathLoose(d)))) return 'inside';
  // Also where a link to it is: a project around that link could replace it
  const around = denied.some(d => {
    const place = path.resolve(d);
    const link = path.join(
      realpathLoose(path.dirname(place)),
      path.basename(place)
    );
    return [realpathLoose(place), link].some(p => atOrBelow(p, real));
  });
  return around ? 'around' : undefined;
}

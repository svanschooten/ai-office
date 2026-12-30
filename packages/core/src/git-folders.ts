import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitSettings } from './git-settings';

/**
 * Which folders git uses for a `.git`, and what else it runs or takes its
 * settings from. The sandbox and the file tools both go by this, so that what
 * one protects the other does too.
 */

/** Git's own files that name a folder hold one path. */
const MAX_GIT_FILE_BYTES = 64 * 1024;
const MAX_SETTINGS_BYTES = 8 * 1024 * 1024;
const MAX_LINKS = 40;
const SEPARATOR = path.sep === '/' ? '/' : /[\\/]/;

export interface GitPlace {
  path: string;
  /** The links on the way there. */
  links: string[];
}

/** Something outside a git folder that git goes by. */
export interface GitUse extends GitPlace {
  /** The file or link that leads to it. */
  from: string;
  /** Git looks for a folder there, so an empty one is as good as none. */
  folder: boolean;
}

/** The folder with the scripts that husky's hooks start. */
export const HUSKY = '.husky';

/** What git itself keeps in a git folder: the folders, and the files. */
const GIT_FOLDERS = new Set([
  ...['hooks', 'info', 'objects', 'refs', 'reftable', 'logs'],
  ...['modules', 'worktrees', 'branches', 'remotes'],
]);
const GIT_FILES = new Set([
  ...['config', 'config.worktree', 'HEAD', 'packed-refs', 'index', 'shallow'],
  ...['commondir', 'gitdir'],
]);
/** Many folders, with nothing in them that git runs or takes settings from. */
const NOT_LOOKED_THROUGH = new Set(['objects', 'node_modules']);

export function isInFolder(folder: string, target: string): boolean {
  const rel = path.relative(folder, target);
  return (
    rel === '' ||
    (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  );
}

function readSmallFile(
  file: string,
  maxBytes = MAX_GIT_FILE_BYTES
): string | undefined {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > maxBytes) return undefined;
    return fs.readFileSync(file, 'utf8');
  } catch {
    // Not there, or out of reach: git can't follow it either
    return undefined;
  }
}

/** Where `target` leads from the folder `from`, also when nothing is there. */
export function followPath(from: string, target: string): GitPlace {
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
  const git = followPath(folder, name);
  const places = [git];
  let used = git.path;
  const named = /^gitdir: ([^\r\n]+)/.exec(readSmallFile(used) ?? '')?.[1];
  if (named !== undefined) {
    // Git takes it from where the file is, not from where a link to it is
    const gitDir = followPath(path.dirname(used), named);
    places.push(gitDir);
    used = gitDir.path;
  }
  const common = readSmallFile(path.join(used, 'commondir'))?.trimEnd();
  if (common !== undefined && common !== '') {
    places.push(followPath(used, common));
  }
  return places;
}

/** Where each link leads that is in a folder, or, with `names`, by one of those. */
function linksIn(folder: string, names?: ReadonlySet<string>): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    // Not a folder, not there, or out of reach
    return [];
  }
  return entries.flatMap(entry => {
    if (names !== undefined && !names.has(entry.name)) return [];
    const at = path.join(folder, entry.name);
    if (entry.isSymbolicLink()) return [at];
    return entry.isDirectory() && !NOT_LOOKED_THROUGH.has(entry.name)
      ? linksIn(at)
      : [];
  });
}

const GIT_NAMES = new Set([...GIT_FOLDERS, ...GIT_FILES]);

/** The settings that hold for all repositories of the user. */
function ownSettingsFiles(): string[] {
  const home = os.homedir();
  const set = process.env['XDG_CONFIG_HOME'] ?? '';
  const config = set === '' ? path.join(home, '.config') : set;
  return [
    '/etc/gitconfig',
    path.join(config, 'git', 'config'),
    path.join(home, '.gitconfig'),
  ];
}

/** A path as a setting gives it; undefined for one that isn't in a project. */
function settingPath(value: string): string | undefined {
  const given = value.replace(/^:\(optional\)/, '');
  if (given === '~' || given.startsWith('~/')) {
    return path.join(os.homedir(), given.slice(1));
  }
  return given === '' || /^(~|%\(prefix\))/.test(given) ? undefined : given;
}

/**
 * What git goes by besides its git folders, for the work in `work`: the folder
 * that `core.hooksPath` names, the files that its settings include, and what
 * links in all of those lead to. Not what a hook starts in turn, nor a program
 * that another setting names. Each comes after what leads to it.
 * @param work The folder with the `.git`, or a bare repository itself
 * @param places The git folders, as from `gitPlaces`
 */
export function gitUses(work: string, places: readonly GitPlace[]): GitUse[] {
  const uses: GitUse[] = [];
  const looked = new Set<string>();
  /** Take what is there, and what the links in it lead to. */
  const take = (use: GitUse) => {
    uses.push(use);
    // Not all of a folder that the work itself is in
    if (looked.has(use.path) || isInFolder(use.path, work)) return;
    looked.add(use.path);
    linksIn(use.path).forEach(takeLink);
  };
  const takeLink = (link: string) => {
    const to = followPath(path.dirname(link), path.basename(link));
    take({ ...to, from: link, folder: path.basename(link) === 'hooks' });
  };

  const settings = ownSettingsFiles();
  for (const { path: folder } of places) {
    if (looked.has(folder)) continue;
    looked.add(folder);
    linksIn(folder, GIT_NAMES).forEach(takeLink);
    settings.push(
      path.join(folder, 'config'),
      path.join(folder, 'config.worktree')
    );
  }

  /** Where git works from, which a path of the hooks starts at. */
  const tops = new Set([work]);
  const hooks: { value: string; from: string }[] = [];
  const read = new Set<string>();
  // Grows on the way, with the files that are included
  for (const file of settings) {
    const real = followPath(path.dirname(file), path.basename(file)).path;
    if (read.has(real)) continue;
    read.add(real);
    const text = readSmallFile(real, MAX_SETTINGS_BYTES);
    if (text === undefined) continue;
    for (const { name, value } of gitSettings(text)) {
      const given = settingPath(value);
      if (given === undefined) continue;
      if (name === 'core.hookspath') hooks.push({ value: given, from: file });
      if (name === 'core.worktree') {
        tops.add(followPath(path.dirname(real), given).path);
      }
      // On any condition: it may hold on another branch
      if (name === 'include.path' || name === 'includeif.path') {
        const included = path.resolve(path.dirname(file), given);
        const to = followPath(path.dirname(file), given);
        take({ ...to, from: file, folder: false });
        settings.push(included);
      }
    }
  }
  for (const { value, from } of hooks) {
    for (const top of tops) {
      const to = followPath(top, value);
      // Husky's own folder `_` has what git runs, and that runs what is above
      const parts = to.path.split(path.sep);
      const husky = parts.lastIndexOf(HUSKY);
      const folder =
        husky === -1 ? to.path : parts.slice(0, husky + 1).join(path.sep);
      take({ links: to.links, path: folder, from, folder: true });
    }
  }
  return uses;
}

/** Git takes a folder with these for a git folder, whatever its name. */
function isGitFolder(folder: string): boolean {
  // Also a link that leads nowhere, as HEAD can be
  const has = (name: string) =>
    fs.lstatSync(path.join(folder, name), { throwIfNoEntry: false }) !==
    undefined;
  try {
    return has('HEAD') && (has('commondir') || (has('objects') && has('refs')));
  } catch {
    return false;
  }
}

function hasGit(folder: string): boolean {
  try {
    const git = path.join(folder, '.git');
    return fs.lstatSync(git, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return false;
  }
}

/** Whether git, used in a folder, takes the folder itself for a repository. */
export function isBareRepository(folder: string): boolean {
  if (!isGitFolder(folder)) return false;
  const [git, named] = gitPlaces(folder);
  // Git passes over a `.git` that is no repository
  return !hasGit(folder) || !isGitFolder((named ?? git)!.path);
}

/** `folder` and each one above it, the nearest first. */
function* upFrom(folder: string): Generator<string> {
  for (let at = folder; ; at = path.dirname(at)) {
    yield at;
    if (path.dirname(at) === at) return;
  }
}

export interface Repository {
  /** Where its work is, or the bare repository itself. */
  work: string;
  places: GitPlace[];
}

/** The repositories that a project lies in, from the folders above it. */
export function repositoriesAbove(root: string): Repository[] {
  const found: Repository[] = [];
  for (const work of upFrom(path.dirname(root))) {
    if (hasGit(work)) found.push({ work, places: gitPlaces(work) });
    if (isBareRepository(work)) {
      found.push({ work, places: [{ path: work, links: [] }] });
    }
  }
  return found;
}

/**
 * The git folder that a project is a part of: where git keeps its hooks, for
 * one. Not one that the project only lies in, as a worktree can.
 */
export function gitFolderWith(
  root: string,
  above = repositoriesAbove(root)
): string | undefined {
  return above
    .flatMap(({ places }) => places)
    .map(place => place.path)
    .find(folder => {
      if (!isInFolder(folder, root)) return false;
      const [first] = path.relative(folder, root).split(path.sep);
      return first === '' || GIT_NAMES.has(first!);
    });
}

/**
 * Whether `target` is in a git folder in `root`: one that a `.git` above it
 * leads to, or one by the files in it. Not the work of a worktree that lies in
 * a git folder. Also what git goes by elsewhere in `root`, such as the folder
 * with the hooks. Both paths have no links in them, and `target` is a file.
 */
export function isInGitFolder(root: string, target: string): boolean {
  if (path.relative(root, target).split(path.sep).includes(HUSKY)) return true;
  const uses = ({ work, places }: Repository) =>
    gitUses(work, places).some(use => isInFolder(use.path, target));
  /** The nearest folder above with a `.git`: the work is in there. */
  let work: string | undefined;
  for (const folder of upFrom(path.dirname(target))) {
    if (!isInFolder(root, folder)) break;
    if (work === undefined && isGitFolder(folder)) return true;
    if (hasGit(folder)) {
      work ??= folder;
      const near = work;
      const places = gitPlaces(folder);
      const used = places.some(
        place =>
          isInFolder(place.path, target) &&
          (place.path === near || !isInFolder(place.path, near))
      );
      if (used || uses({ work: folder, places })) return true;
    }
  }
  const above = repositoriesAbove(root);
  if (gitFolderWith(root, above) !== undefined) return true;
  return above.some(
    repository =>
      repository.places.some(
        ({ path: place }) =>
          isInFolder(root, place) && isInFolder(place, target)
      ) || uses(repository)
  );
}

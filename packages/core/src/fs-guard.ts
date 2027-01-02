import * as fs from 'fs';
import * as path from 'path';
import { HIDDEN_LINKS_FILE, hiddenLinks } from './hidden-links';
import { setImmediate as nextTurn } from 'timers/promises';
import { isInFolder as isInside, isInGitFolder } from './git-folders';

/**
 * Shared file-system guard for every tool that touches the project directory.
 * Resolves a user supplied path against a root and refuses anything that ends
 * up outside it (traversal, absolute paths, sibling prefixes, symlinks, hard
 * links) or that the workspace policy forbids.
 */

const OFFICE_FORBIDDEN_PATHS = [
  '.ai-office/*.db*',
  '.ai-office/lancedb/',
  '.ai-office/project.md',
  // It tells the CLI which project a folder is: only the office writes it
  '.ai-office/project.json',
  // Nor may a worker uncover what stays hidden
  '.ai-office/hidden.json',
  // A template grants tools: only the user writes them
  '.ai-office/positions/',
  // Nor the know-how a worker is told to follow
  '.ai-office/playbooks/',
  // Nor may a worker change the checks it is judged by
  '.ai-office/checks.yaml',
];

/** Also in a subfolder, which may become a project of its own. */
const atAnyDepth = (patterns: string[]) =>
  patterns.flatMap(pattern => [pattern, `**/${pattern}`]);

/**
 * Always forbidden for the generic file tools. `.ai-office/project.md` is only
 * reachable through `manage_project_doc`; other `.ai-office` markdown (wiki
 * pages) stays writable.
 */
export const DEFAULT_FORBIDDEN_PATHS = [
  '.git/',
  '.env',
  '.env.*',
  ...atAnyDepth(OFFICE_FORBIDDEN_PATHS),
];

/**
 * Readable, but written only by the office's own tools: each worker's notes
 * (`.ai-office/notes/<worker>.md`) only grow, through its `write_note`, and
 * what the user attached (`.ai-office/attachments/`) stays as it was sent.
 */
const OFFICE_WRITTEN_PATHS = atAnyDepth([
  '.ai-office/notes/',
  '.ai-office/attachments/',
]);

export const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Folders that never count toward the workspace size limit. */
const SIZE_EXCLUDED_DIRS = new Set(['.git', 'node_modules', '.ai-office']);

export class FsGuardError extends Error {
  constructor(message: string) {
    super(`Access denied: ${message}`);
    this.name = 'FsGuardError';
  }
}

export interface FsPolicy {
  /** Glob-like patterns relative to the root. Defaults are always added. */
  forbiddenPaths?: string[] | undefined;
  /**
   * Allowed file extensions (with or without leading dot). Unset = any.
   * Use `""` to allow files without an extension (Dockerfile, Makefile).
   */
  allowedExtensions?: string[] | undefined;
  /** Maximum size of a single file read or written. */
  maxFileBytes?: number | undefined;
  /**
   * Maximum total size of the workspace after a write, excluding `.git`,
   * `node_modules` and `.ai-office`. Unset = unlimited.
   */
  maxTotalBytes?: number | undefined;
}

export interface ResolveOptions {
  /** The target must already exist (reads, listings). */
  mustExist?: boolean;
  /** Error message when `mustExist` fails. */
  notFoundMessage?: string;
  /**
   * Policy to enforce, including the default forbidden paths. Omit to only
   * enforce containment (used by tools with a fixed, trusted target).
   */
  policy?: FsPolicy | undefined;
  /** Apply the extension allowlist (files only, not directories). */
  checkExtension?: boolean;
}

/** Build a policy from a position's `workspace` config. */
export function policyFromWorkspace(
  workspace:
    | {
        max_size_mb?: number | undefined;
        allowed_extensions?: string[] | undefined;
        forbidden_paths?: string[] | undefined;
      }
    | undefined
): FsPolicy {
  return {
    forbiddenPaths: workspace?.forbidden_paths,
    allowedExtensions: workspace?.allowed_extensions,
    maxFileBytes: DEFAULT_MAX_FILE_BYTES,
    maxTotalBytes:
      workspace?.max_size_mb !== undefined
        ? workspace.max_size_mb * 1024 * 1024
        : undefined,
  };
}

/**
 * Resolve the real location of `target`. For paths that do not exist yet the
 * deepest existing ancestor is resolved and the remaining segments appended.
 * Dangling symlinks are rejected because their destination is unknown.
 */
function realpathLenient(target: string): string {
  const missing: string[] = [];
  let current = target;
  for (;;) {
    try {
      const real = fs.realpathSync(current);
      return path.join(real, ...missing.reverse());
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      // realpath fails for dangling symlinks too; lstat tells them apart.
      let isDangling = false;
      try {
        isDangling = fs.lstatSync(current).isSymbolicLink();
      } catch {
        // Missing for real: keep walking up.
      }
      if (isDangling) {
        throw new FsGuardError('Path is a dangling symbolic link');
      }
      const parent = path.dirname(current);
      if (parent === current) throw error;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Kept, as a walk asks for each pattern once per file. Patterns come from
 * config, so there are few; without the `g` or `y` flag a RegExp has no state.
 */
const compiled = new Map<string, RegExp>();

function patternToRegExp(pattern: string): RegExp {
  const known = compiled.get(pattern);
  if (known !== undefined) return known;
  const source = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__GLOBSTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__GLOBSTAR__/g, '.*');
  const re = new RegExp(`^${source}$`, 'i');
  compiled.set(pattern, re);
  return re;
}

/**
 * True when `rel` (posix separators) matches the pattern or lies below a
 * matching directory. Patterns without a slash match any path segment; patterns
 * with a slash are anchored at the root.
 */
export function matchesForbidden(rel: string, pattern: string): boolean {
  const normalized = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  const trimmed = normalized.replace(/\/+$/, '');
  if (!trimmed) return false;
  const re = patternToRegExp(trimmed);
  const segments = rel.split('/');
  if (!trimmed.includes('/')) {
    return segments.some(segment => re.test(segment));
  }
  for (let i = 1; i <= segments.length; i++) {
    if (re.test(segments.slice(0, i).join('/'))) return true;
  }
  return false;
}

function normalizeExtension(ext: string): string {
  if (ext === '' || ext === '.') return '';
  return (ext.startsWith('.') ? ext : `.${ext}`).toLowerCase();
}

/**
 * Resolve `userPath` inside `root` and return the absolute, symlink-free path.
 * Throws FsGuardError (message starts with "Access denied") on any violation.
 */
export function resolveInside(
  root: string,
  userPath: string,
  options: ResolveOptions = {}
): string {
  if (userPath.includes('\0')) {
    throw new FsGuardError('Path contains a null byte');
  }

  const realRoot = fs.realpathSync(root);
  // Treat backslashes as separators on every platform so `..\x` cannot slip by.
  let requested = userPath.replace(/\\/g, '/');
  // An absolute path through a symlinked root (e.g. /tmp vs /private/tmp) is
  // still inside the sandbox: rebase it onto the real root.
  const lexicalRoot = path.resolve(root);
  if (path.isAbsolute(requested)) {
    const absolute = path.resolve(requested);
    if (!isInside(realRoot, absolute) && isInside(lexicalRoot, absolute)) {
      requested = path.relative(lexicalRoot, absolute) || '.';
    }
  }
  const target = path.resolve(realRoot, requested);

  if (!isInside(realRoot, target)) {
    throw new FsGuardError('Path is outside the sandbox');
  }

  const real = realpathLenient(target);
  if (!isInside(realRoot, real)) {
    throw new FsGuardError('Path resolves outside the sandbox');
  }

  if (options.mustExist === true && !fs.existsSync(real)) {
    throw new Error(options.notFoundMessage ?? `Not found: ${userPath}`);
  }

  const rel = path.relative(realRoot, real).split(path.sep).join('/');
  const policy = options.policy;
  if (policy && rel !== '') {
    assertNotForbidden(rel, policy);
    if (options.checkExtension === true && policy.allowedExtensions) {
      const allowed = policy.allowedExtensions.map(normalizeExtension);
      if (!allowed.includes(path.extname(real).toLowerCase())) {
        throw new FsGuardError(
          `File extension "${path.extname(real)}" is not allowed`
        );
      }
    }
  }

  return real;
}

/** `rel` is relative to the root, with posix separators and no links in it. */
function assertNotForbidden(rel: string, policy: FsPolicy): void {
  const patterns = [
    ...DEFAULT_FORBIDDEN_PATHS,
    ...(policy.forbiddenPaths ?? []),
  ];
  const hit = patterns.find(p => matchesForbidden(rel, p));
  if (hit !== undefined) {
    throw new FsGuardError(`Path is forbidden by workspace policy (${hit})`);
  }
}

/** Patterns whose matches stay readable (but not writable) in the sandbox. */
const READ_ONLY_PATTERNS = new Set([
  '.git',
  '.ai-office/project.md',
  '.ai-office/project.json',
  '.ai-office/hidden.json',
  '.ai-office/positions',
  '.ai-office/playbooks',
  '.ai-office/notes',
  '.ai-office/checks.yaml',
]);

export function isReadOnlyPattern(pattern: string): boolean {
  return READ_ONLY_PATTERNS.has(
    pattern
      .replace(/\\/g, '/')
      .replace(/^\*\*\/(?=\.ai-office\/)/, '')
      .replace(/\/+$/, '')
  );
}

/** What a link with a hidden name leads to. */
interface HiddenByLink {
  link: string;
  pattern: string;
  real: string;
  /** It is on the office's list, so it stays hidden without the link. */
  kept?: boolean;
}

/** How long the links that were found count: a model often reads many files. */
const LINKS_COUNT_MS = 10_000;
/** After this long the walk lets the rest of the office go on. */
const TURN_MS = 10;
const linksFound = new Map<string, Promise<HiddenByLink[]>>();

/** Look for links again at the next use: the list of what is hidden changed. */
export function forgetFoundLinks(): void {
  linksFound.clear();
}

/**
 * Throws for a resolved path that a link with a hidden name leads to, such as
 * one named `.env`: the sandbox hides that as well. A new link counts within
 * ten seconds, and one that was there at a run in the sandbox goes on counting.
 */
export async function assertNotHiddenByLink(
  root: string,
  target: string,
  policy: FsPolicy
): Promise<void> {
  const realRoot = fs.realpathSync(root);
  const patterns = [
    ...DEFAULT_FORBIDDEN_PATHS,
    ...(policy.forbiddenPaths ?? []),
  ];
  const key = JSON.stringify([realRoot, patterns]);
  let found = linksFound.get(key);
  if (found === undefined) {
    found = findHiddenByLink(realRoot, patterns);
    linksFound.set(key, found);
    const forget = () => linksFound.delete(key);
    found.then(() => setTimeout(forget, LINKS_COUNT_MS).unref(), forget);
  }
  const hit = (await found).find(({ real }) => isInside(real, target));
  if (hit !== undefined) {
    throw new FsGuardError(
      `Path is forbidden by workspace policy (${hit.pattern}): ${hit.link} ${
        hit.kept === true
          ? `led to it, or still does. Only the user can show it again: remove that link, and then take the file off ${HIDDEN_LINKS_FILE} with ai-office project unhide`
          : 'leads to it'
      }`
    );
  }
}

/** Looks through the project's folders, which can be many, a few at a time. */
async function findHiddenByLink(
  realRoot: string,
  patterns: string[]
): Promise<HiddenByLink[]> {
  const found: HiddenByLink[] = [];
  for (const { link, pattern, target } of hiddenLinks(realRoot)) {
    const real = realpathOf(path.join(realRoot, target));
    if (!patterns.includes(pattern) || real === undefined) continue;
    // The file may have come with a repository
    if (real !== realRoot && isInside(realRoot, real)) {
      found.push({ link, pattern, real, kept: true });
    }
  }
  const folders = [''];
  let since = performance.now();
  for (let folder = folders.pop(); folder !== undefined;) {
    if (performance.now() - since > TURN_MS) {
      await nextTurn();
      since = performance.now();
    }
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(path.join(realRoot, folder), {
        withFileTypes: true,
      });
    } catch {
      // Gone, or out of reach
    }
    for (const entry of entries) {
      const rel = path.posix.join(folder, entry.name);
      if (!entry.isSymbolicLink()) {
        if (!entry.isDirectory() || entry.name === 'node_modules') continue;
        if (!patterns.some(p => matchesForbidden(rel, p))) folders.push(rel);
        continue;
      }
      const pattern = patterns.find(
        p => !isReadOnlyPattern(p) && matchesForbidden(rel, p)
      );
      if (pattern === undefined) continue;
      const real = realpathOf(path.join(realRoot, rel));
      if (real !== undefined && real !== realRoot) {
        found.push({ link: rel, pattern, real });
      }
    }
    folder = folders.pop();
  }
  return found;
}

/** Undefined for a link that leads nowhere. */
function realpathOf(link: string): string | undefined {
  try {
    return fs.realpathSync(link);
  } catch {
    return undefined;
  }
}

/** Throws for a resolved path that only the office's own tools write. */
export function assertNotOfficeWritten(root: string, real: string): void {
  const rel = path
    .relative(fs.realpathSync(root), real)
    .split(path.sep)
    .join('/');
  const hit = OFFICE_WRITTEN_PATHS.find(p => matchesForbidden(rel, p));
  if (hit !== undefined) {
    throw new FsGuardError(
      hit.includes('attachments')
        ? `Path is written only by the office (${hit}): what the user attached can be read, not changed. Write a copy elsewhere`
        : `Path is written only by the office (${hit}); add to your own notes with write_note`
    );
  }
}

/**
 * Total size in bytes of the regular files below `dir`. Symlinks and the
 * folders in SIZE_EXCLUDED_DIRS are skipped; entries that vanish or cannot be
 * read while walking are ignored.
 */
function directorySize(dir: string): number {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SIZE_EXCLUDED_DIRS.has(entry.name)) total += directorySize(full);
    } else if (entry.isFile()) {
      try {
        total += fs.statSync(full).size;
      } catch {
        // Removed or unreadable since readdir.
      }
    }
  }
  return total;
}

/**
 * Throws when writing `bytes` to `target` would break the size limits, or
 * change a git folder: git runs what its settings and hooks say. Every write
 * for a worker comes by here.
 */
export function assertWriteAllowed(
  root: string,
  target: string,
  bytes: number,
  policy: FsPolicy | undefined
): void {
  assertNotInGit(fs.realpathSync(root), target);
  const maxFile = policy?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (bytes > maxFile) {
    throw new FsGuardError(`File exceeds the ${maxFile} byte limit`);
  }
  if (policy?.maxTotalBytes !== undefined) {
    let existing = 0;
    try {
      existing = fs.statSync(target).size;
    } catch {
      // New file.
    }
    const projected = directorySize(fs.realpathSync(root)) - existing + bytes;
    if (projected > policy.maxTotalBytes) {
      throw new FsGuardError(
        `Workspace would exceed the ${policy.maxTotalBytes} byte limit`
      );
    }
  }
}

function assertNotInGit(realRoot: string, target: string): void {
  if (isInGitFolder(realRoot, target)) {
    throw new FsGuardError('Path is in a git folder, which only git changes');
  }
}

const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
// Opening a FIFO or device without O_NONBLOCK blocks the whole process.
const NONBLOCK = fs.constants.O_NONBLOCK ?? 0;

/** Linux: a handle on a folder to go on from. Node doesn't name it. */
const O_PATH = 0x200000;
const DESCRIPTORS = '/proc/self/fd';
/**
 * Whether files can be opened from an open folder, and an open file says where
 * it is. Only Linux has this; elsewhere a path is opened as it was checked.
 */
const HAS_DESCRIPTORS =
  process.platform === 'linux' && fs.existsSync(DESCRIPTORS);

/** What is called `name` in an open folder, wherever that folder is by now. */
const inFolder = (folder: number, name: string) =>
  `${DESCRIPTORS}/${folder}/${name}`;

/** Where an open file or folder really is, when the platform can tell us. */
function descriptorPath(fd: number): string | undefined {
  try {
    return fs.readlinkSync(`${DESCRIPTORS}/${fd}`);
  } catch {
    return undefined;
  }
}

/** What a use of a file asks of the place where it really is. */
type Judge = (realRoot: string, actual: string) => void;

function judgeFor(policy: FsPolicy | undefined, writes: boolean): Judge {
  return (realRoot, actual) => {
    if (!isInside(realRoot, actual)) {
      throw new FsGuardError('Path resolves outside the sandbox');
    }
    // Without a policy the office itself chose the file
    if (policy !== undefined && actual !== realRoot) {
      const rel = path.relative(realRoot, actual).split(path.sep).join('/');
      assertNotForbidden(rel, policy);
      if (writes) assertNotOfficeWritten(realRoot, actual);
    }
    if (writes) assertNotInGit(realRoot, actual);
  };
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** Opens a folder in an open one; a link isn't followed. */
function openFolder(parent: number, name: string): number {
  try {
    return fs.openSync(
      inFolder(parent, name),
      O_PATH | NOFOLLOW | fs.constants.O_DIRECTORY
    );
  } catch (error) {
    if (codeOf(error) !== 'ENOTDIR' && codeOf(error) !== 'ELOOP') throw error;
    throw new FsGuardError(
      `Path resolves outside the sandbox, or ${name} is a link now or no folder`
    );
  }
}

/**
 * Go to the folder that `target` is in, one folder at a time and through no
 * link, and use it while it is open. `target` has no links in it when it is
 * checked, so one on the way was put there since. With `make`, folders that are
 * missing are made, each where the judge allows it.
 */
function withParent<T>(
  root: string,
  target: string,
  judge: Judge,
  make: boolean,
  use: (
    parent: number,
    name: string,
    /** Throws unless the judge allows an open file, or a name in `parent`. */
    allow: (what: { fd: number } | { name: string }) => void
  ) => T
): T {
  const realRoot = fs.realpathSync(root);
  const from = isInside(realRoot, target) ? realRoot : path.resolve(root);
  if (!isInside(from, target)) {
    throw new FsGuardError('Path is outside the sandbox');
  }
  const parts = path.relative(from, target).split(path.sep);
  const last = parts.pop();
  const name = last === undefined || last === '' ? '.' : last;
  let parent = fs.openSync(realRoot, O_PATH | fs.constants.O_DIRECTORY);
  const whereIs = (fd: number) => {
    const actual = descriptorPath(fd);
    if (actual === undefined) {
      throw new FsGuardError('Path can not be told from its open file');
    }
    return actual;
  };
  try {
    for (const [i, part] of parts.entries()) {
      let next: number;
      try {
        next = openFolder(parent, part);
      } catch (error) {
        if (!make || codeOf(error) !== 'ENOENT') throw error;
        // The whole path: what is to be in it counts as well
        judge(realRoot, path.join(whereIs(parent), ...parts.slice(i), name));
        try {
          fs.mkdirSync(inFolder(parent, part));
        } catch (made) {
          if (codeOf(made) !== 'EEXIST') throw made;
        }
        next = openFolder(parent, part);
      }
      fs.closeSync(parent);
      parent = next;
    }
    return use(parent, name, what =>
      judge(
        realRoot,
        'fd' in what ? whereIs(what.fd) : path.join(whereIs(parent), what.name)
      )
    );
  } catch (error) {
    // The number of an open folder tells nobody which file it was
    if (error instanceof Error && codeOf(error) !== undefined) {
      error.message = error.message.replace(/\/proc\/self\/fd\/[^']*/, target);
    }
    throw error;
  } finally {
    fs.closeSync(parent);
  }
}

/** Reject anything but a single-link regular file. */
function assertPlainFile(fd: number): fs.Stats {
  const stat = fs.fstatSync(fd);
  if (!stat.isFile()) {
    throw new FsGuardError('Not a regular file');
  }
  if (stat.nlink > 1) {
    // A hard link can point at a file outside the sandbox; realpath can't tell.
    throw new FsGuardError('File is hard-linked');
  }
  return stat;
}

/** Read a text file inside `root` without following a final symlink. */
export function readFileGuarded(
  root: string,
  target: string,
  policy: FsPolicy | undefined
): string {
  return readBytesGuarded(root, target, policy).toString('utf8');
}

/** The same, for a file that may not be text. */
export function readBytesGuarded(
  root: string,
  target: string,
  policy: FsPolicy | undefined
): Buffer {
  const flags = fs.constants.O_RDONLY | NOFOLLOW | NONBLOCK;
  const read = (fd: number) => {
    const stat = assertPlainFile(fd);
    const maxFile = policy?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    if (stat.size > maxFile) {
      throw new FsGuardError(`File exceeds the ${maxFile} byte limit`);
    }
    return fs.readFileSync(fd);
  };
  if (!HAS_DESCRIPTORS) return withOpen(fs.openSync(target, flags), read);
  return withParent(
    root,
    target,
    judgeFor(policy, false),
    false,
    (parent, name, allow) =>
      withOpen(fs.openSync(inFolder(parent, name), flags), fd => {
        allow({ fd });
        return read(fd);
      })
  );
}

/** The names in a folder inside `root`, without following a link to it. */
export function listFolderGuarded(
  root: string,
  target: string,
  policy: FsPolicy | undefined
): string[] {
  if (!HAS_DESCRIPTORS) return fs.readdirSync(target);
  return withParent(
    root,
    target,
    judgeFor(policy, false),
    false,
    (parent, name, allow) =>
      withOpen(openFolder(parent, name), fd => {
        allow({ fd });
        return fs.readdirSync(`${DESCRIPTORS}/${fd}`);
      })
  );
}

/**
 * Write a file inside `root`, creating parent folders, without following a
 * link. Checks the opened file before truncating it, or, with `append`, adds
 * to its end. The policy, if any, holds for where the file really is.
 */
export function writeFileGuarded(
  root: string,
  target: string,
  content: string,
  {
    append = false,
    policy,
  }: { append?: boolean; policy?: FsPolicy | undefined } = {}
): void {
  const write = (fd: number) => {
    assertPlainFile(fd);
    if (append) {
      fs.writeSync(fd, content, fs.fstatSync(fd).size);
    } else {
      fs.ftruncateSync(fd, 0);
      fs.writeFileSync(fd, content);
    }
  };
  if (!HAS_DESCRIPTORS) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    withOpen(openToWrite(target).fd, write);
    return;
  }
  withParent(
    root,
    target,
    judgeFor(policy, true),
    true,
    (parent, name, allow) => {
      allow({ name });
      const file = inFolder(parent, name);
      const { fd, made } = openToWrite(file);
      withOpen(fd, () => {
        try {
          allow({ fd });
        } catch (error) {
          if (made) removeOwn(file, fd);
          throw error;
        }
        write(fd);
      });
    }
  );
}

/** Opens a file to write, and says whether this call made it. */
function openToWrite(file: string): { fd: number; made: boolean } {
  const flags = fs.constants.O_WRONLY | NOFOLLOW | NONBLOCK;
  const { O_CREAT, O_EXCL } = fs.constants;
  for (let tries = 0; ; tries++) {
    try {
      return {
        fd: fs.openSync(file, flags | O_CREAT | O_EXCL, 0o644),
        made: true,
      };
    } catch (error) {
      if (codeOf(error) !== 'EEXIST') throw error;
    }
    try {
      return { fd: fs.openSync(file, flags), made: false };
    } catch (error) {
      // Removed in between: it can be made now
      if (codeOf(error) !== 'ENOENT' || tries === 3) throw error;
    }
  }
}

/** Remove a file that this call made, if it is still the one of that name. */
function removeOwn(file: string, fd: number): void {
  const own = fs.fstatSync(fd);
  const there = fs.lstatSync(file, { throwIfNoEntry: false });
  if (there?.ino === own.ino && there.dev === own.dev) {
    fs.rmSync(file, { force: true });
  }
}

function withOpen<T>(fd: number, use: (fd: number) => T): T {
  try {
    return use(fd);
  } finally {
    fs.closeSync(fd);
  }
}

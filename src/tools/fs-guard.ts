import * as fs from 'fs';
import * as path from 'path';

/**
 * Shared file-system guard for every tool that touches the project directory.
 * Resolves a user supplied path against a root and refuses anything that ends
 * up outside it (traversal, absolute paths, sibling prefixes, symlinks) or that
 * the workspace policy forbids.
 */

export const DEFAULT_FORBIDDEN_PATHS = ['.git/', '.env*', '.ai-office/*.db*'];
export const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024;

export class FsGuardError extends Error {
  constructor(message: string) {
    super(`Access denied: ${message}`);
    this.name = 'FsGuardError';
  }
}

export interface FsPolicy {
  /** Glob-like patterns relative to the root. Defaults are always added. */
  forbiddenPaths?: string[] | undefined;
  /** Allowed file extensions (with or without leading dot). Unset = any. */
  allowedExtensions?: string[] | undefined;
  /** Maximum size of a single file read or written. */
  maxFileBytes?: number | undefined;
  /** Maximum total size of the workspace after a write. Unset = unlimited. */
  maxTotalBytes?: number | undefined;
}

export interface ResolveOptions {
  /** The target must already exist (reads, listings). */
  mustExist?: boolean;
  /** Error message when `mustExist` fails. */
  notFoundMessage?: string;
  /** Policy to enforce. Omit to only enforce containment. */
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

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return (
    rel === '' ||
    (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel))
  );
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
      try {
        fs.lstatSync(current);
        throw new FsGuardError('Path is a dangling symbolic link');
      } catch (lstatError) {
        if (lstatError instanceof FsGuardError) throw lstatError;
      }
      const parent = path.dirname(current);
      if (parent === current) throw error;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

function patternToRegExp(pattern: string): RegExp {
  const source = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__GLOBSTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__GLOBSTAR__/g, '.*');
  return new RegExp(`^${source}$`, 'i');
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
  const requested = userPath.replace(/\\/g, '/');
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
    const patterns = [
      ...DEFAULT_FORBIDDEN_PATHS,
      ...(policy.forbiddenPaths ?? []),
    ];
    const hit = patterns.find(p => matchesForbidden(rel, p));
    if (hit !== undefined) {
      throw new FsGuardError(`Path is forbidden by workspace policy (${hit})`);
    }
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

/** Total size in bytes of all regular files below `dir` (symlinks skipped). */
export function directorySize(dir: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += directorySize(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

/** Throws when writing `bytes` to `target` would break the size limits. */
export function assertWriteAllowed(
  root: string,
  target: string,
  bytes: number,
  policy: FsPolicy | undefined
): void {
  const maxFile = policy?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (bytes > maxFile) {
    throw new FsGuardError(`File exceeds the ${maxFile} byte limit`);
  }
  if (policy?.maxTotalBytes !== undefined) {
    const existing = fs.existsSync(target) ? fs.statSync(target).size : 0;
    const projected = directorySize(fs.realpathSync(root)) - existing + bytes;
    if (projected > policy.maxTotalBytes) {
      throw new FsGuardError(
        `Workspace would exceed the ${policy.maxTotalBytes} byte limit`
      );
    }
  }
}

const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

/** Read a file without following a symlink at the final component. */
export function readFileGuarded(
  target: string,
  policy: FsPolicy | undefined
): string {
  const fd = fs.openSync(target, fs.constants.O_RDONLY | NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error(`Not a file: ${target}`);
    const maxFile = policy?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    if (stat.size > maxFile) {
      throw new FsGuardError(`File exceeds the ${maxFile} byte limit`);
    }
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** Write a file, creating parent folders, without following a final symlink. */
export function writeFileGuarded(target: string, content: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const fd = fs.openSync(
    target,
    fs.constants.O_WRONLY |
      fs.constants.O_CREAT |
      fs.constants.O_TRUNC |
      NOFOLLOW,
    0o644
  );
  try {
    fs.writeFileSync(fd, content);
  } finally {
    fs.closeSync(fd);
  }
}

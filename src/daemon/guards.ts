import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { NextFunction, Request, Response } from 'express';

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** The hostname of a Host header, without the port. */
function hostnameOf(header: string): string {
  const h = header.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0] ?? '';
}

/**
 * Only answer requests addressed to a known name. A website that rebinds its
 * DNS to 127.0.0.1 still sends its own name in the Host header, so it is refused.
 */
export function hostGuard(extraHosts: readonly string[] = []) {
  const allowed = new Set(
    [...LOOPBACK_HOSTS, ...extraHosts].map(h => h.toLowerCase())
  );
  return (req: Request, res: Response, next: NextFunction): void => {
    const header = req.headers.host;
    if (typeof header !== 'string' || !allowed.has(hostnameOf(header))) {
      res.status(421).json({ error: 'Misdirected request: unexpected Host' });
      return;
    }
    next();
  };
}

export function isLoopbackAddress(host: string): boolean {
  return (
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    /^127\./.test(host)
  );
}

/** realpath of the nearest existing ancestor, plus the not-yet-existing rest. */
function realpathLoose(p: string): string {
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

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export interface WorkspaceRoots {
  /** Allowed parent folders. Defaults to the user's home folder. */
  roots?: readonly string[] | undefined;
  /** Never allowed, even inside a root (the AI.Office data folder). */
  denied: readonly string[];
}

/**
 * Check that a project's rootDirectory is inside an allowed workspace root.
 * @returns the real path to use
 * @throws Error with a user-facing message when it isn't allowed
 */
export function validateRootDirectory(
  rootDirectory: unknown,
  { roots, denied }: WorkspaceRoots
): string {
  if (typeof rootDirectory !== 'string' || rootDirectory === '') {
    throw new Error('rootDirectory must be a non-empty string');
  }
  if (!path.isAbsolute(rootDirectory)) {
    throw new Error('rootDirectory must be an absolute path');
  }
  const real = realpathLoose(rootDirectory);
  const allowedRoots = (roots && roots.length > 0 ? roots : [os.homedir()]).map(
    realpathLoose
  );
  if (denied.some(d => isInside(real, realpathLoose(d)))) {
    throw new Error('rootDirectory may not be inside the AI.Office data folder');
  }
  if (!allowedRoots.some(r => isInside(real, r))) {
    throw new Error(
      'rootDirectory is outside the allowed workspace roots (see workspace_roots in config.yaml)'
    );
  }
  return real;
}

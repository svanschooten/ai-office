import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { ApiError, errorBody } from './errors';
import {
  dataFolderClash,
  isInside,
  realpathLoose,
} from '../runtime/data-folder';

export { dataFolderClash };

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Split a Host header into its hostname and (optional) port. */
function parseHost(header: string): { hostname: string; port?: string } {
  const h = header.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    const rest = h.slice(end + 1);
    return {
      hostname: h.slice(0, end + 1),
      ...(rest.startsWith(':') ? { port: rest.slice(1) } : {}),
    };
  }
  const [hostname = '', port] = h.split(':');
  return { hostname, ...(port !== undefined ? { port } : {}) };
}

/** Wildcard bind addresses: not a name a client would use. */
const WILDCARD_HOSTS = ['0.0.0.0', '::', '[::]'];

/** The bound address as a Host header name, or undefined for wildcards. */
export function hostHeaderName(bindHost: string): string | undefined {
  if (WILDCARD_HOSTS.includes(bindHost)) return undefined;
  return bindHost.includes(':') && !bindHost.startsWith('[')
    ? `[${bindHost}]`
    : bindHost;
}

/**
 * Only answer requests addressed to a known name. A website that rebinds its
 * DNS to 127.0.0.1 still sends its own name in the Host header, so it is refused.
 * A port in the header must match the port the request actually arrived on,
 * unless `viaProxy` says a proxy passed it on: the port is then the proxy's.
 */
export function hostGuard(
  extraHosts: readonly string[] = [],
  viaProxy: (req: Request) => boolean = () => false
) {
  const allowed = new Set(
    [...LOOPBACK_HOSTS, ...extraHosts].map(h => h.toLowerCase())
  );
  return (req: Request, res: Response, next: NextFunction): void => {
    const header = req.headers.host;
    const parsed = typeof header === 'string' ? parseHost(header) : undefined;
    const portOk =
      parsed?.port === undefined ||
      parsed.port === String(req.socket.localPort) ||
      viaProxy(req);
    if (!parsed || !allowed.has(parsed.hostname) || !portOk) {
      const error = new ApiError(
        'misdirected_request',
        'Misdirected request: unexpected Host'
      );
      res.status(error.status).json(errorBody(error));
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
    /^(::ffff:)?127(\.\d{1,3}){3}$/.test(host)
  );
}

export interface WorkspaceRoots {
  /** Allowed parent folders. Defaults to the user's home folder. */
  roots?: readonly string[] | undefined;
  /** Never in or around a project, even inside a root (the data folder). */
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
  // The check below makes do with paths where it can't look: a new folder
  // is refused instead
  fs.statSync(real, { throwIfNoEntry: false });
  const clash = dataFolderClash(real, denied);
  if (clash === 'inside') {
    throw new Error(
      'rootDirectory may not be inside the AI.Office data folder, nor where its logs or backups are'
    );
  }
  if (clash === 'around') {
    throw new Error(
      "rootDirectory may not contain the AI.Office data folder, or workers could read the stored keys and change the office's settings: choose a folder that doesn't contain it"
    );
  }
  if (!allowedRoots.some(r => isInside(real, r))) {
    throw new Error(
      'rootDirectory is outside the allowed workspace roots (see workspace_roots in config.yaml)'
    );
  }
  return real;
}

/** Whether an address is one of `proxies`, the way `trust proxy` reads them. Throws on one that is no address. */
export function proxyMatcher(
  proxies: readonly string[]
): (address: string, hop: number) => boolean {
  if (proxies.length === 0) return () => false;
  return express()
    .set('trust proxy', [...proxies])
    .get('trust proxy fn') as (address: string, hop: number) => boolean;
}

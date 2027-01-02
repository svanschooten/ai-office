/**
 * Staying until the office stops, which keeps WSL running. One process is
 * enough for that, however often the office is opened.
 */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

const POLL_MS = 5000;
/** A restart is not the end: a service takes a few seconds to come back. */
const GONE_MS = 30_000;

/** Where the name is held, as each system wants it. */
function addressOf(name: string): string {
  const id = createHash('sha256').update(name).digest('hex');
  // Linux's abstract sockets are no files, so none is left behind
  if (process.platform === 'linux') return `\0ai-office-stay-${id}`;
  if (process.platform === 'win32') return `\\\\.\\pipe\\ai-office-stay-${id}`;
  // A file, in the user's own temporary folder. A Mac takes no long path
  return path.join(os.tmpdir(), `ai-office-stay-${id.slice(0, 16)}`);
}

/** Undefined when the address is taken. */
function listen(address: string): Promise<net.Server | undefined> {
  const server = net.createServer(socket => socket.destroy());
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) =>
      error.code === 'EADDRINUSE' ? resolve(undefined) : reject(error)
    );
    server.listen(address, () => resolve(server));
  });
}

function answers(address: string): Promise<boolean> {
  return new Promise(resolve => {
    const line = net.connect(address);
    line.once('connect', () => {
      line.destroy();
      resolve(true);
    });
    line.once('error', () => resolve(false));
  });
}

/** Hold a name until the process ends; undefined if another holds it. */
async function hold(name: string): Promise<net.Server | undefined> {
  const address = addressOf(name);
  const held = await listen(address);
  if (held !== undefined || !path.isAbsolute(address)) return held;
  // The file of one that was killed stays, and nobody answers there
  if (process.platform === 'win32' || (await answers(address)))
    return undefined;
  fs.rmSync(address, { force: true });
  return listen(address);
}

/** Resolves once the office has stopped; at once when another stays already. */
export async function stay(
  home: string,
  runs: () => Promise<boolean>,
  signal: AbortSignal,
  { pollMs = POLL_MS, goneMs = GONE_MS } = {}
): Promise<'stopped' | 'another'> {
  const held = await hold(home);
  if (held === undefined) return 'another';
  try {
    // Counted from a check that failed, never from the last that did not: the
    // clock jumps ahead when the PC sleeps between two of them
    let gone: number | undefined;
    while (!signal.aborted) {
      if (await runs()) gone = undefined;
      else if (gone === undefined) gone = Date.now();
      else if (Date.now() - gone >= goneMs) break;
      await new Promise<void>(resolve => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', done);
          resolve();
        };
        const timer = setTimeout(done, pollMs);
        signal.addEventListener('abort', done);
      });
    }
    return 'stopped';
  } finally {
    held.close();
  }
}

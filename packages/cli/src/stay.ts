/**
 * Staying until the office stops, which keeps WSL running. One process is
 * enough for that, however often the office is opened.
 */
import { createHash } from 'crypto';
import * as net from 'net';

const POLL_MS = 5000;
/** A restart is not the end: a service takes a few seconds to come back. */
const GONE_MS = 30_000;

/** Hold a name that the system frees with the process; false if it is taken. */
async function hold(name: string): Promise<net.Server | undefined> {
  const server = net.createServer(socket => socket.destroy());
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) =>
      error.code === 'EADDRINUSE' ? resolve(undefined) : reject(error)
    );
    // Linux's abstract sockets are no files, so none is left behind
    const id = createHash('sha256').update(name).digest('hex');
    server.listen(`\0ai-office-stay-${id}`, () => resolve(server));
  });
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
    let seen = Date.now();
    while (!signal.aborted && Date.now() - seen < goneMs) {
      if (await runs()) seen = Date.now();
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

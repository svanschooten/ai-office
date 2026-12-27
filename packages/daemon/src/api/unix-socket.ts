/**
 * The optional Unix socket. Only its owner may open it (mode 0600), and that
 * permission is the authentication.
 */
import * as fs from 'fs';
import type * as http from 'http';
import type { Socket } from 'net';
import { Logger } from '@svanschooten/ai-office-core/logger';

export function listenOnSocket(
  server: http.Server,
  file: string,
  trust: (socket: Socket) => void
): http.Server {
  // Left over from a daemon that didn't stop cleanly; the PID file has
  // already ruled out a running one
  if (fs.statSync(file, { throwIfNoEntry: false })?.isSocket() === true) {
    fs.rmSync(file);
  }
  server.on('connection', trust);
  server.on('error', error => {
    Logger.error('API Server: can not listen on the socket', {
      socket: file,
      error: error.message,
    });
  });
  // Created without permissions for others, not narrowed afterwards
  const umask = process.umask(0o177);
  try {
    server.listen(file, () => {
      Logger.info(`API Server: Listening on ${file}`);
    });
  } finally {
    process.umask(umask);
  }
  return server;
}

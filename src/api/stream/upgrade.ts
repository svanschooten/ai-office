/**
 * Upgrade requests go through the same app as any other, so that a WebSocket
 * is checked exactly as a request is. The route then takes the connection.
 */
import * as http from 'http';
import type { Socket } from 'net';
import type { Duplex } from 'stream';

export interface Upgrade {
  /** Take the connection over from HTTP. */
  accept(): { req: http.IncomingMessage; socket: Duplex; head: Buffer };
}

const upgrades = new WeakMap<http.IncomingMessage, Upgrade>();

export function upgradeOf(req: http.IncomingMessage): Upgrade | undefined {
  return upgrades.get(req);
}

export function handleUpgrades(
  server: http.Server,
  app: (req: http.IncomingMessage, res: http.ServerResponse) => void
): void {
  server.on('upgrade', (req, socket, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    if (req.method !== 'GET') {
      socket.end(
        'HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'
      );
      return;
    }
    const res = new http.ServerResponse(req);
    res.shouldKeepAlive = false;
    res.assignSocket(socket as Socket);
    // An answer rather than an upgrade ends the connection
    res.once('finish', () => {
      res.detachSocket(socket as Socket);
      socket.end();
    });
    upgrades.set(req, {
      accept: () => {
        res.detachSocket(socket as Socket);
        return { req, socket, head };
      },
    });
    app(req, res);
  });
}

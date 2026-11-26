/**
 * HTTPS to a daemon whose certificate is pinned by its fingerprint. Nothing,
 * the token included, is sent before the certificate has matched.
 */
import * as https from 'https';
import * as net from 'net';
import * as tls from 'tls';
import type { Duplex } from 'stream';

type Connected = (error: Error | null, socket: Duplex) => void;

export class PinnedAgent extends https.Agent {
  constructor(private readonly fingerprint: string) {
    super();
  }

  // Hands the socket over only once it is known to be the right one
  override createConnection(
    options: https.RequestOptions,
    callback?: Connected
  ): undefined {
    const host = options.host ?? 'localhost';
    // On success the error is null; on failure there is no usable socket
    const failed = (error: Error) => callback?.(error, socket);
    const socket = tls.connect({
      host,
      port: Number(options.port),
      servername: net.isIP(host) === 0 ? host : undefined,
      // The fingerprint is checked instead of a chain of authorities
      rejectUnauthorized: false,
    });
    socket.once('error', failed);
    socket.once('secureConnect', () => {
      const presented = socket.getPeerCertificate().fingerprint256;
      if (presented !== this.fingerprint) {
        socket.destroy(
          new Error(
            `The daemon's certificate is not the pinned one: its fingerprint is ${presented}`
          )
        );
        return;
      }
      socket.off('error', failed);
      callback?.(null, socket);
    });
    return undefined;
  }
}

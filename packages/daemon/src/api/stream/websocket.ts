/** The same events over a WebSocket, one JSON message each, server to client. */
import type { WebSocket } from 'ws';
import type { Sink } from './hub';

/** Queued bytes from which a client counts as not keeping up. */
const BUSY_BYTES = 64 * 1024;
const POLL_MS = 20;

export function socketSink(socket: WebSocket): Sink {
  let answered = true;
  socket.on('pong', () => {
    answered = true;
  });
  // A broken connection closes; there is nothing more to do about it
  socket.on('error', () => socket.terminate());
  // Commands go over REST: one place for validation and authentication
  socket.on('message', () => {
    socket.close(1008, 'Send commands over the REST API');
  });
  const open = () => socket.readyState === socket.OPEN;

  return {
    send: event => {
      if (!open()) return false;
      socket.send(JSON.stringify(event));
      return socket.bufferedAmount < BUSY_BYTES;
    },
    drain: () =>
      new Promise(resolve => {
        const check = () => {
          if (!open() || socket.bufferedAmount < BUSY_BYTES) resolve();
          else setTimeout(check, POLL_MS);
        };
        check();
      }),
    buffered: () => socket.bufferedAmount,
    ping: () => {
      // No answer to the last ping: the other end is gone
      if (!answered) socket.terminate();
      else if (open()) {
        answered = false;
        socket.ping();
      }
    },
    close: reason => {
      if (reason === 'slow') socket.terminate();
      else if (reason === 'revoked') socket.close(1008, 'Access ended');
      else socket.close(1001, 'The office is stopping');
    },
    onClose: listener => {
      if (socket.readyState === socket.CLOSED) listener();
      else socket.once('close', listener);
    },
  };
}

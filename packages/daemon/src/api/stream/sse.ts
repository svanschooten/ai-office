/** Server-sent events: one `data:` line of JSON per event, `id:` its seq. */
import type { ServerResponse } from 'http';
import type { Sink } from './hub';

/** How long a browser waits before it reconnects. */
const RETRY_MS = 3000;

export function sseSink(res: ServerResponse, from: number): Sink {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    // Asks nginx to pass events on as they come
    'X-Accel-Buffering': 'no',
  });
  // Where to resume from, even if the connection drops before any event
  res.write(`retry: ${RETRY_MS}\nid: ${from}\n\n`);
  const writable = () => !res.writableEnded && !res.destroyed;

  return {
    send: event =>
      writable() &&
      res.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`),
    drain: () =>
      new Promise(resolve => {
        const done = () => {
          res.off('drain', done);
          res.off('close', done);
          resolve();
        };
        if (!writable() || !res.writableNeedDrain) resolve();
        else res.on('drain', done).on('close', done);
      }),
    buffered: () => res.writableLength,
    ping: () => {
      if (writable()) res.write(': ping\n\n');
    },
    close: reason => {
      if (reason === 'slow') res.destroy();
      else res.end();
    },
    onClose: listener => {
      if (res.destroyed) listener();
      else res.once('close', listener);
    },
  };
}

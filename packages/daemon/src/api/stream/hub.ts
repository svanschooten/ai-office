/**
 * Feeds the event log to connected clients (ticket 054). Every stream reads
 * the log from its own place, so nothing is lost or sent twice: being told of
 * a new event only says that it is time to read.
 */
import type { OfficeEvent } from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type {
  EventQuery,
  EventRepository,
} from '../../store/repositories/events';
import { ApiError } from '../errors';
import { eventView, EventView } from './view';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** Why the server ends a stream. */
export type CloseReason = 'revoked' | 'slow' | 'shutdown';

/** A client's connection, whatever carries it. */
export interface Sink {
  /** Queue an event; false when the client isn't keeping up right now. */
  send(event: EventView): boolean;
  /** Resolves once what is queued has gone out, or the connection ends. */
  drain(): Promise<void>;
  /** Bytes queued and not yet sent. */
  buffered(): number;
  /** Keep the connection alive. */
  ping(): void;
  close(reason: CloseReason): void;
  onClose(listener: () => void): void;
}

export interface StreamRequest {
  /** Send events after this sequence number; from now on without it. */
  after?: number | undefined;
  filter: Pick<EventQuery, 'types' | 'projectId' | 'projectIds' | 'workerId'>;
  tokenId: string;
  /** Whether the caller may still read: asked again as the stream runs. */
  allowed: () => Promise<boolean>;
}

export interface StreamOptions {
  heartbeatMs: number;
  /** How often the log is looked at for events nobody announced. */
  pollMs: number;
  /** A client further behind than this is disconnected. */
  bufferLimit: number;
  /** How long a replay waits for a client to take what it was sent. */
  drainTimeoutMs: number;
  maxPerToken: number;
}

const DEFAULTS: StreamOptions = {
  heartbeatMs: 15_000,
  pollMs: 1_000,
  bufferLimit: 4 * 1024 * 1024,
  drainTimeoutMs: 30_000,
  maxPerToken: 20,
};

const BATCH = 100;

interface Stream {
  sink: Sink;
  admission: Admission;
  request: StreamRequest;
  cursor: number;
  /** Up to here is history, sent at the client's pace. */
  replayTo: number;
  closed: boolean;
  reading: boolean;
  again: boolean;
}

/** A place held for one stream of a token, until it is released. */
export interface Admission {
  /** Give the place up; only the first call counts. */
  release(): void;
}

export interface ChangeSource {
  subscribe(listener: (event: OfficeEvent) => void): () => void;
}

export class EventStreams {
  private readonly streams = new Set<Stream>();
  /** Places held per token: open streams and those still opening. */
  private readonly held = new Map<string, number>();
  private readonly options: StreamOptions;
  private timers: NodeJS.Timeout[] = [];
  private unsubscribe: (() => void) | undefined;
  private seen = 0;

  constructor(
    private readonly log: Pick<EventRepository, 'list' | 'head'>,
    private readonly changes?: ChangeSource | undefined,
    options: Partial<StreamOptions> = {}
  ) {
    this.options = { ...DEFAULTS, ...options };
  }

  /** How many streams are open. */
  get size(): number {
    return this.streams.size;
  }

  /**
   * Hold a place for a stream of the token, or refuse one that holds too
   * many already. Taken at once, so that streams opened together can't all
   * get in before any of them is counted.
   */
  admit(tokenId: string): Admission {
    const held = this.held.get(tokenId) ?? 0;
    if (held >= this.options.maxPerToken) {
      throw new ApiError(
        'rate_limited',
        `This token already has ${held} streams open`
      );
    }
    this.held.set(tokenId, held + 1);
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        const left = (this.held.get(tokenId) ?? 1) - 1;
        if (left > 0) this.held.set(tokenId, left);
        else this.held.delete(tokenId);
      },
    };
  }

  /** Where a stream without `after` starts. */
  head(): Promise<number> {
    return this.log.head();
  }

  /** Start a stream in the place `admission` holds; without one, take one. */
  async open(
    sink: Sink,
    request: StreamRequest,
    admission: Admission = this.admit(request.tokenId)
  ): Promise<void> {
    const stream: Stream = {
      sink,
      admission,
      request,
      cursor: 0,
      replayTo: 0,
      closed: false,
      reading: false,
      again: false,
    };
    // Heard even while the head is being read
    sink.onClose(() => this.forget(stream));
    let head: number;
    try {
      head = await this.log.head();
    } catch (error) {
      admission.release();
      throw error;
    }
    if (stream.closed) return;
    stream.cursor = request.after ?? head;
    stream.replayTo = head;
    this.streams.add(stream);
    this.start();
    this.wake(stream);
  }

  /** Access was withdrawn: end the streams that may no longer read, now. */
  async recheck(): Promise<void> {
    await Promise.all(
      Array.from(this.streams, async stream => {
        try {
          if (!(await stream.request.allowed())) this.end(stream, 'revoked');
        } catch (error) {
          this.failed(error);
        }
      })
    );
  }

  /** End every stream; clients resume once the office is back. */
  close(): void {
    for (const stream of Array.from(this.streams)) {
      this.end(stream, 'shutdown');
    }
  }

  private start(): void {
    if (this.timers.length > 0) return;
    this.unsubscribe = this.changes?.subscribe(() => this.wakeAll());
    const poll = setInterval(() => {
      this.log.head().then(
        head => {
          if (head === this.seen) return;
          this.seen = head;
          this.wakeAll();
        },
        (error: unknown) => this.failed(error)
      );
    }, this.options.pollMs);
    const heartbeat = setInterval(() => {
      for (const stream of this.streams) void this.beat(stream);
    }, this.options.heartbeatMs);
    this.timers = [poll, heartbeat];
    for (const timer of this.timers) timer.unref();
  }

  private forget(stream: Stream): void {
    stream.closed = true;
    stream.admission.release();
    this.streams.delete(stream);
    if (this.streams.size > 0) return;
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  private end(stream: Stream, reason: CloseReason): void {
    if (stream.closed) return;
    this.forget(stream);
    stream.sink.close(reason);
  }

  private async beat(stream: Stream): Promise<void> {
    try {
      if (!(await stream.request.allowed())) this.end(stream, 'revoked');
      else if (stream.sink.buffered() > this.options.bufferLimit) {
        this.end(stream, 'slow');
      } else if (!stream.closed) stream.sink.ping();
    } catch (error) {
      this.failed(error);
    }
  }

  private wakeAll(): void {
    for (const stream of this.streams) this.wake(stream);
  }

  /** Read what is new for a stream, one reader at a time. */
  private wake(stream: Stream): void {
    if (stream.reading) {
      stream.again = true;
      return;
    }
    stream.reading = true;
    void (async () => {
      try {
        do {
          stream.again = false;
          await this.read(stream);
        } while (stream.again && !stream.closed);
      } catch (error) {
        // The client resumes from the last event it has
        this.failed(error);
        this.end(stream, 'shutdown');
      } finally {
        stream.reading = false;
      }
    })();
  }

  private async read(stream: Stream): Promise<void> {
    const { filter } = stream.request;
    // A filter that lets no type through has nothing to read
    if (filter.types?.length === 0) return;
    for (;;) {
      const head = await this.log.head();
      const events = await this.log.list({
        ...filter,
        after: stream.cursor,
        limit: BATCH,
      });
      // Access may have ended since the stream was opened
      if (events.length > 0 && !(await stream.request.allowed())) {
        this.end(stream, 'revoked');
      }
      for (const event of events) {
        if (stream.closed) return;
        const keepingUp = stream.sink.send(eventView(event));
        stream.cursor = event.seq;
        if (event.seq <= stream.replayTo) {
          if (!keepingUp && !(await this.drained(stream.sink))) {
            this.end(stream, 'slow');
          }
        } else if (stream.sink.buffered() > this.options.bufferLimit) {
          this.end(stream, 'slow');
        }
      }
      if (events.length < BATCH) {
        // Nothing else up to there matches: don't look at it again
        stream.cursor = Math.max(stream.cursor, head);
        return;
      }
      if (stream.closed) return;
    }
  }

  private drained(sink: Sink): Promise<boolean> {
    return new Promise(resolve => {
      const timer = setTimeout(
        () => resolve(false),
        this.options.drainTimeoutMs
      );
      void sink.drain().then(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }

  private failed(error: unknown): void {
    Logger.error('API Server: event stream failed', {
      error: errorMessage(error),
    });
  }
}

/** The live event stream over SSE and WebSocket (ticket 054). */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import { WebSocket } from 'ws';
import { HttpServer, HttpServerDeps } from '../../src/api/http-server';
import { EventStreams, Sink, StreamOptions } from '../../src/api/stream/hub';
import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import type { Scope } from '@svanschooten/ai-office-core/auth';
import { EVENT_TYPES, EventInput } from '@svanschooten/ai-office-core/events';
import { EventBus } from '../../src/runtime/event-bus';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

let access: Awaited<ReturnType<typeof testAuth>>;
let bus: EventBus;
let server: HttpServer;
let base: string;
const open: AbortController[] = [];

const project = {
  id: 'p1',
  description: 'd',
  rootDirectory: '/tmp',
  status: 'executing',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

async function serve(streaming: Partial<StreamOptions> = {}) {
  const workers = new Map(
    [
      ['w1', 'p1'],
      ['w2', 'p2'],
    ].map(([id, current_project]) => [
      id,
      {
        getConfig: () => ({
          id,
          name: `name-${id}`,
          // As an office from before roles has it: no role of its own
          position: id === 'w1' ? 'project-manager' : 'coder',
          backend: 'b',
          model: 'm',
          current_project,
        }),
      },
    ])
  );
  const deps: HttpServerDeps = testApiDeps({
    auth: access.auth,
    daemon: { stop: async () => undefined },
    office: {
      getActiveWorkers: () => workers,
      getDatabase: () => ({ workers: { get: async () => undefined } }),
    } as never,
    ceo: {
      projects: { listProjects: () => [project, { ...project, id: 'p2' }] },
      getStatus: () => ({
        ceo: { name: 'CEO', backend: 'b', model: 'm', status: 'working' },
      }),
    } as never,
    backends: new BackendsStore({ backends: {} }),
    eventLog: access.database.events,
    messages: access.database.messages,
    changes: bus,
    streaming,
  });
  server = new HttpServer(deps, {
    port: 0,
    corsOrigins: ['https://app.example'],
  });
  const port = await server.listen();
  base = `127.0.0.1:${port}/api/v1`;
}

beforeEach(async () => {
  access = await testAuth();
  bus = new EventBus(access.database.events);
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const controller of open.splice(0)) controller.abort();
  await server?.close(0);
  vi.useRealTimers();
  await access.database.close();
});

const paused = (projectId?: string): EventInput => ({
  type: 'project.paused',
  actor: 'user',
  projectId,
  data: {},
});

const token = async (scopes: Scope[] = ['read'], projects?: string[]) =>
  access.auth.tokens.create({ name: 't', scopes, projects });

interface Event {
  seq: number;
  type: string;
  project_id?: string;
}

/** An open stream: the events and comments received so far. */
async function follow(query: string, headers: Record<string, string>) {
  const controller = new AbortController();
  open.push(controller);
  const response = await fetch(`http://${base}/events${query}`, {
    headers,
    signal: controller.signal,
  });
  const events: Event[] = [];
  const received = { text: '', ended: false };
  if (response.status === 200) {
    void (async () => {
      let pending = '';
      try {
        for await (const chunk of response.body!) {
          const text = Buffer.from(chunk).toString();
          received.text += text;
          pending += text;
          const blocks = pending.split('\n\n');
          pending = blocks.pop()!;
          for (const block of blocks) {
            const data = block.match(/^data: (.*)$/m)?.[1];
            if (data !== undefined) events.push(JSON.parse(data) as Event);
          }
        }
      } catch {
        // Aborted by the test
      }
      received.ended = true;
    })();
  }
  return { response, events, received, stop: () => controller.abort() };
}

const seqs = (events: Event[]) => events.map(e => e.seq);
const soon = (check: () => unknown) =>
  vi.waitFor(check, { timeout: 10_000, interval: 10 });

describe('server-sent events', () => {
  it('streams what happens from now on', async () => {
    await serve();
    await bus.emit(paused('p1'));
    const { secret } = await token();
    const stream = await follow('', bearer(secret));
    expect(stream.response.headers.get('content-type')).toContain(
      'text/event-stream'
    );
    // Where to resume from is said before any event
    await soon(() => expect(stream.received.text).toContain('id: 1\n'));
    await bus.emit(paused('p1'));
    await soon(() => expect(seqs(stream.events)).toEqual([2]));
    expect(stream.events[0]).toMatchObject({
      type: 'project.paused',
      actor: 'user',
      project_id: 'p1',
      data: {},
    });
    expect(stream.received.text).toContain('id: 2\ndata: {');
  });

  it('resumes after Last-Event-ID without losing or repeating', async () => {
    await serve();
    const { secret } = await token();
    for (let i = 0; i < 250; i++) await bus.emit(paused('p1'));
    const first = await follow('?since=0', bearer(secret));
    const writing = (async () => {
      for (let i = 0; i < 50; i++) await bus.emit(paused('p1'));
    })();
    await soon(() => expect(first.events.length).toBeGreaterThan(120));
    first.stop();
    const last = first.events.at(-1)!.seq;
    // A reconnect sends the header, and the same URL as before
    const second = await follow('?since=0', {
      ...bearer(secret),
      'Last-Event-ID': String(last),
    });
    await writing;
    await bus.emit(paused('p1'));
    await soon(() => expect(second.events.at(-1)?.seq).toBe(301));
    expect([...seqs(first.events), ...seqs(second.events)]).toEqual(
      Array.from({ length: 301 }, (_, i) => i + 1)
    );
  });

  it('finds events nobody announced', async () => {
    await serve({ pollMs: 20 });
    const stream = await follow('', bearer((await token()).secret));
    await access.database.events.append(paused('p1'));
    await soon(() => expect(seqs(stream.events)).toEqual([1]));
  });

  it('filters by project and type', async () => {
    await serve();
    const { secret } = await token();
    const stream = await follow(
      '?project=p1&types=project.*,task.created',
      bearer(secret)
    );
    await bus.emit(paused('p2'));
    await bus.emit({
      type: 'backend.resumed',
      actor: 'api',
      projectId: 'p1',
      data: { backend: 'b' },
    });
    await bus.emit(paused('p1'));
    await soon(() => expect(seqs(stream.events)).toEqual([3]));
    for (const bad of ['?types=nope.*', '?since=-1']) {
      expect((await follow(bad, bearer(secret))).response.status).toBe(400);
    }
    const header = { ...bearer(secret), 'Last-Event-ID': 'x' };
    expect((await follow('', header)).response.status).toBe(400);
  });

  it('shows a token only what it may see', async () => {
    await serve();
    const audit: EventInput = {
      type: 'config.updated',
      actor: 'api',
      projectId: 'p1',
      data: { file: 'f', action: 'add' },
    };
    for (const event of [paused('p1'), paused('p2'), paused(), audit]) {
      await bus.emit(event);
    }
    const see = async (scopes: Scope[], projects?: string[], query = '') => {
      const { secret } = await token(scopes, projects);
      const response = await fetch(`http://${base}/events${query}`, {
        headers: { ...bearer(secret), accept: 'application/json' },
      });
      const page = (await response.json()) as { items: Event[] };
      return seqs(page.items);
    };
    expect(await see(['read'])).toEqual([1, 2, 3]);
    expect(await see(['read', 'admin'])).toEqual([1, 2, 3, 4]);
    expect(await see(['read', 'admin'], ['p1'])).toEqual([1]);
    expect(await see(['read'], undefined, '?types=config.updated')).toEqual([]);
    expect(await see(['read'], undefined, '?since=2')).toEqual([3]);

    const limited = await token(['read'], ['p1']);
    const stream = await follow('?since=0', bearer(limited.secret));
    await soon(() => expect(seqs(stream.events)).toEqual([1]));
    const none = await follow(
      '?since=0&types=api.mutation',
      bearer(limited.secret)
    );
    await bus.emit(paused('p1'));
    await soon(() => expect(seqs(stream.events)).toEqual([1, 5]));
    expect(none.events).toEqual([]);
  });

  it('ends once the token is revoked', async () => {
    await serve({ heartbeatMs: 20 });
    const { id, secret } = await token();
    const stream = await follow('', bearer(secret));
    await access.auth.tokens.revoke(id);
    await soon(() => expect(stream.received.ended).toBe(true));
    await bus.emit(paused('p1'));
    expect(stream.events).toEqual([]);
  });

  it('ends with the session, also when opened with its ticket', async () => {
    await serve({ heartbeatMs: 20 });
    const { id } = await token();
    const { secret, id: sessionId } = await access.auth.sessions.start(id);
    const ticket = access.auth.tickets.issue({ tokenId: id, sessionId });
    const streams = [
      await follow('', {
        cookie: `aio_session=${secret}`,
        'x-requested-with': 'fetch',
      }),
      await follow(`?ticket=${ticket}`),
    ];
    await access.auth.sessions.end(secret);
    for (const stream of streams) {
      await soon(() => expect(stream.received.ended).toBe(true));
    }
  });

  it('ends at once when access is withdrawn over the API', async () => {
    // The usual heartbeat is too late to be what ends them
    await serve();
    const { secret: admin } = await token(['read', 'admin']);
    const remove = (route: string, headers = bearer(admin)) =>
      fetch(`http://${base}${route}`, { method: 'DELETE', headers });
    const kept = await follow('', bearer(admin));
    const phone = await token();
    const browser = async () => {
      const { secret, id } = await access.auth.sessions.start(phone.id);
      const headers = {
        cookie: `aio_session=${secret}`,
        'x-requested-with': 'fetch',
      };
      return { id, headers, stream: await follow('', headers) };
    };
    const [one, two] = [await browser(), await browser()];
    const own = await follow('', bearer(phone.secret));

    expect((await remove('/auth/session', one.headers)).status).toBe(200);
    await soon(() => expect(one.stream.received.ended).toBe(true));
    expect(two.stream.received.ended).toBe(false);

    expect((await remove(`/auth/sessions/${two.id}`)).status).toBe(200);
    await soon(() => expect(two.stream.received.ended).toBe(true));
    expect(own.received.ended).toBe(false);

    expect((await remove(`/tokens/${phone.id}`)).status).toBe(200);
    await soon(() => expect(own.received.ended).toBe(true));
    expect(kept.received.ended).toBe(false);
  });

  it('sends heartbeats', async () => {
    await serve({ heartbeatMs: 20 });
    const stream = await follow('', bearer((await token()).secret));
    await soon(() => expect(stream.received.text).toContain(': ping\n\n'));
  });

  it('opens with a ticket, and limits the streams of a token', async () => {
    await serve({ maxPerToken: 2 });
    const { secret } = await token();
    const response = await fetch(`http://${base}/auth/stream-ticket`, {
      method: 'POST',
      headers: bearer(secret),
    });
    const { ticket } = (await response.json()) as { ticket: string };
    expect((await follow(`?ticket=${ticket}`, {})).response.status).toBe(200);
    expect((await follow('', bearer(secret))).response.status).toBe(200);
    expect((await follow('', bearer(secret))).response.status).toBe(429);
    expect((await follow('', {})).response.status).toBe(401);
  });

  it('answers HEAD without opening a stream', async () => {
    await serve({ maxPerToken: 1 });
    const { secret } = await token();
    for (let i = 0; i < 2; i++) {
      const response = await fetch(`http://${base}/events`, {
        method: 'HEAD',
        headers: bearer(secret),
        signal: AbortSignal.timeout(2000),
      });
      expect(response.status).toBe(200);
    }
  });

  it('counts streams opened at the same time', async () => {
    await serve({ maxPerToken: 2 });
    const { secret } = await token();
    // A slow log: each stream is still opening as the next one asks
    const head = access.database.events.head.bind(access.database.events);
    vi.spyOn(access.database.events, 'head').mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
      return head();
    });
    const statuses = await Promise.all(
      Array.from({ length: 6 }, async () => {
        const stream = await follow('', bearer(secret));
        return stream.response.status;
      })
    );
    expect(statuses.filter(s => s === 200)).toHaveLength(2);
    expect(statuses.filter(s => s === 429)).toHaveLength(4);
  });

  it('gives a place back when a stream ends', async () => {
    await serve({ maxPerToken: 1 });
    const { secret } = await token();
    const first = await follow('', bearer(secret));
    expect(first.response.status).toBe(200);
    first.stop();
    await soon(async () =>
      expect((await follow('', bearer(secret))).response.status).toBe(200)
    );
  });

  it('refuses to resume after an event the log does not have', async () => {
    await serve();
    await bus.emit(paused('p1'));
    const { secret } = await token();
    expect((await follow('?since=1', bearer(secret))).response.status).toBe(
      200
    );
    const ahead = await follow('?since=5', bearer(secret));
    expect(ahead.response.status).toBe(409);
    expect(await ahead.response.json()).toMatchObject({
      error: { code: 'conflict' },
    });
    const header = { ...bearer(secret), 'Last-Event-ID': '2' };
    expect((await follow('', header)).response.status).toBe(409);
    const page = await fetch(`http://${base}/events?since=5`, {
      headers: { ...bearer(secret), accept: 'application/json' },
    });
    expect(page.status).toBe(409);
  });

  it('does not hold up a stopping office', async () => {
    await serve();
    const stream = await follow('', bearer((await token()).secret));
    const started = Date.now();
    await server.close(5000);
    expect(Date.now() - started).toBeLessThan(2000);
    await soon(() => expect(stream.received.ended).toBe(true));
  });
});

describe('slow clients', () => {
  const sink = (over: Partial<Sink>) => {
    const closed: string[] = [];
    return {
      closed,
      sent: [] as number[],
      send(event: { seq: number }) {
        this.sent.push(event.seq);
        return true;
      },
      drain: () => Promise.resolve(),
      buffered: () => 0,
      ping: () => undefined,
      close: (reason: string) => {
        closed.push(reason);
      },
      onClose: () => undefined,
      ...over,
    };
  };
  const request = (after: number) => ({
    after,
    filter: {},
    tokenId: 't',
    allowed: async () => true,
  });

  it('gives its place back when the log can not be read', async () => {
    const log = {
      list: async () => [],
      head: vi.fn().mockRejectedValueOnce(new Error('database down')),
    };
    const streams = new EventStreams(log, bus, { maxPerToken: 1 });
    await expect(streams.open(sink({}), request(0))).rejects.toThrow(
      'database down'
    );
    log.head.mockResolvedValue(0);
    await streams.open(sink({}), request(0));
    expect(streams.size).toBe(1);
    streams.close();
  });

  it('is disconnected once too much waits to be sent', async () => {
    const streams = new EventStreams(access.database.events, bus, {
      bufferLimit: 10,
    });
    let queued = 0;
    const slow = sink({ buffered: () => (queued += 8) });
    await streams.open(slow, request(0));
    for (let i = 0; i < 3; i++) await bus.emit(paused('p1'));
    await soon(() => expect(slow.closed).toEqual(['slow']));
    expect(streams.size).toBe(0);
  });

  it('may take its time over a replay, but not forever', async () => {
    for (let i = 0; i < 3; i++) await bus.emit(paused('p1'));
    const streams = new EventStreams(access.database.events, bus, {
      drainTimeoutMs: 20,
    });
    const patient = sink({
      send(event: { seq: number }) {
        patient.sent.push(event.seq);
        return false;
      },
    });
    await streams.open(patient, request(0));
    await soon(() => expect(patient.sent).toEqual([1, 2, 3]));
    expect(patient.closed).toEqual([]);

    const stuck = sink({
      send: () => false,
      drain: () => new Promise<void>(() => undefined),
    });
    await streams.open(stuck, request(0));
    await soon(() => expect(stuck.closed).toEqual(['slow']));
    streams.close();
    expect(patient.closed).toEqual(['shutdown']);
  });
});

describe('WebSocket', () => {
  const connect = (query: string, headers: Record<string, string> = {}) => {
    const socket = new WebSocket(`ws://${base}/ws${query}`, { headers });
    const events: Event[] = [];
    socket.on('message', data => events.push(JSON.parse(String(data))));
    const outcome = new Promise<number>(resolve => {
      socket.once('open', () => resolve(101));
      socket.once('unexpected-response', (_req, res) => {
        resolve(res.statusCode!);
        res.resume();
      });
      socket.once('error', () => resolve(0));
    });
    const closed = new Promise<number>(resolve =>
      socket.once('close', resolve)
    );
    return { socket, events, outcome, closed };
  };

  it('sends the same events, resuming where asked', async () => {
    await serve();
    await bus.emit(paused('p1'));
    await bus.emit(paused('p2'));
    const { secret } = await token();
    const client = connect('?since=1', bearer(secret));
    expect(await client.outcome).toBe(101);
    await bus.emit(paused('p1'));
    await soon(() => expect(seqs(client.events)).toEqual([2, 3]));
    client.socket.close();
  });

  it('is checked like any request', async () => {
    await serve();
    const { secret } = await token();
    const other = await token(['interact']);
    expect(await connect('').outcome).toBe(401);
    expect(await connect('', bearer(other.secret)).outcome).toBe(403);
    expect(await connect('?nope=1', bearer(secret)).outcome).toBe(400);
    const from = (origin: string) =>
      connect('', { ...bearer(secret), origin }).outcome;
    expect(await from('https://evil.example')).toBe(403);
    expect(await from('https://app.example')).toBe(101);
    expect(await from(`http://${base.split('/')[0]}`)).toBe(101);
    const plain = await fetch(`http://${base}/ws`, {
      headers: bearer(secret),
    });
    expect(plain.status).toBe(426);
    const ticket = access.auth.tickets.issue({
      tokenId: (await access.auth.tokens.verify(secret))!.id,
    });
    expect(await connect(`?ticket=${ticket}`).outcome).toBe(101);
    expect(await connect(`?ticket=${ticket}`).outcome).toBe(401);
  });

  it('survives a stream that can not start', async () => {
    await serve();
    const { secret } = await token();
    vi.spyOn(access.database.events, 'head')
      .mockResolvedValueOnce(0)
      .mockRejectedValueOnce(new Error('database down'));
    const client = connect('', bearer(secret));
    expect(await client.outcome).toBe(101);
    expect(await client.closed).toBe(1011);
    vi.restoreAllMocks();
    const again = connect('', bearer(secret));
    expect(await again.outcome).toBe(101);
    again.socket.close();
  });

  it('refuses to resume ahead of the log', async () => {
    await serve();
    const { secret } = await token();
    expect(await connect('?since=3', bearer(secret)).outcome).toBe(409);
  });

  it('takes no commands', async () => {
    await serve();
    const client = connect('', bearer((await token()).secret));
    await client.outcome;
    client.socket.send('{"do":"this"}');
    expect(await client.closed).toBe(1008);
  });

  it('closes when access or the office ends', async () => {
    // Beats only when told: a short heartbeat would also cut off a client
    // whose pong a busy machine delays past the next one
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await serve({ heartbeatMs: 60_000 });
    const gone = await token();
    const revoked = connect('', bearer(gone.secret));
    const kept = connect('', bearer((await token()).secret));
    await Promise.all([revoked.outcome, kept.outcome]);
    // A client is open before its stream is: an event shows both are
    await bus.emit(paused('p1'));
    await soon(() => {
      expect(revoked.events).toHaveLength(1);
      expect(kept.events).toHaveLength(1);
    });
    await access.auth.tokens.revoke(gone.id);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await revoked.closed).toBe(1008);
    await server.close(0);
    expect(await kept.closed).toBe(1001);
  });
});

describe('audit log', () => {
  it('pages back from the newest event when asked', async () => {
    await serve();
    for (let i = 0; i < 5; i++) await bus.emit(paused('p1'));
    const { secret } = await token(['read', 'admin']);
    const page = async (query: string) => {
      const response = await fetch(`http://${base}/events/log${query}`, {
        headers: bearer(secret),
      });
      expect(response.status).toBe(200);
      return (await response.json()) as {
        items: Event[];
        nextCursor?: string;
      };
    };
    const oldest = await page('?limit=2');
    expect(seqs(oldest.items)).toEqual([1, 2]);
    const first = await page('?limit=2&order=newest');
    expect(seqs(first.items)).toEqual([5, 4]);
    const second = await page(
      `?limit=2&order=newest&cursor=${first.nextCursor}`
    );
    expect(seqs(second.items)).toEqual([3, 2]);
    const last = await page(
      `?limit=2&order=newest&cursor=${second.nextCursor}`
    );
    expect(seqs(last.items)).toEqual([1]);
    expect(last.nextCursor).toBeUndefined();
  });
});

describe('office snapshot', () => {
  it('shows the office and where to follow it from', async () => {
    await serve();
    await bus.emit(paused('p1'));
    for (const [id, to] of [
      ['a', 'ceo'],
      ['b', 'worker:w1'],
      ['c', 'worker:name-w1'],
    ] as const) {
      await access.database.messages.insert({
        id,
        from: 'user',
        to,
        intent: 'inform',
        subject: 's',
        markdown: 'm',
        createdAt: '2026-01-01T00:00:00.000Z',
      });
    }
    const snapshot = async (projects?: string[]) => {
      const { secret } = await token(['read'], projects);
      const response = await fetch(`http://${base}/office/snapshot`, {
        headers: bearer(secret),
      });
      expect(response.status).toBe(200);
      return response.json();
    };
    expect(await snapshot()).toMatchObject({
      seq: 1,
      projects: [{ id: 'p1' }, { id: 'p2' }],
      workers: [
        { id: 'w1', role: 'project_manager', projectId: 'p1', queueDepth: 2 },
        { id: 'w2', role: 'worker', projectId: 'p2', queueDepth: 0 },
      ],
      ceo: {
        name: 'CEO',
        backend: 'b',
        model: 'm',
        status: 'working',
        queueDepth: 1,
      },
      queues: { ceo: 1, user: 0 },
    });
    const limited = await snapshot(['p2']);
    expect(limited.projects).toMatchObject([{ id: 'p2' }]);
    expect(limited.workers).toMatchObject([{ id: 'w2' }]);
    expect(limited.ceo).toBeUndefined();
    expect(limited.queues).toBeUndefined();
  });
});

describe('event catalogue', () => {
  it('documents every event type', () => {
    const text = fs.readFileSync('docs/events.md', 'utf8');
    const documented = Array.from(
      text.matchAll(/^\| `([a-z_.]+)` \|/gm),
      m => m[1]
    );
    expect(documented.sort()).toEqual([...EVENT_TYPES].sort());
  });
});

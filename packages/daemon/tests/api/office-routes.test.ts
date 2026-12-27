/** The routes about the office itself: its queue, log, checks and restarts. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import {
  ConfigurationError,
  ConflictError,
} from '@svanschooten/ai-office-core/errors';
import { LogWriter } from '@svanschooten/ai-office-core/log-files';
import type { Scope } from '@svanschooten/ai-office-core/auth';
import { HttpServer } from '../../src/api/http-server';
import type { HttpServerDeps } from '../../src/api/http-server';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

let access: Awaited<ReturnType<typeof testAuth>>;
let token: string;
let servers: Server[];

beforeEach(async () => {
  access = await testAuth();
  token = await access.token();
  servers = [];
});

afterEach(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  }
  await access.database.close();
});

/** Ask an office made of `given`; anything else a route uses fails. */
async function office(given: Record<string, unknown>) {
  const deps = testApiDeps({
    auth: access.auth,
    events: { emit: async () => undefined },
    ...given,
  } as Partial<HttpServerDeps>);
  const app = new HttpServer(deps, {}).getApp();
  const server = await new Promise<Server>(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return async (method: string, route: string, body?: object, as = token) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/v1${route}`, {
      method,
      headers: { ...bearer(as), 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
}

describe('restarting', () => {
  it('waits for quiet unless told otherwise', async () => {
    const restart = vi.fn();
    const ask = await office({ daemon: { restart } });
    expect(await ask('POST', '/office/restart')).toEqual({
      status: 202,
      body: { message: 'Restarting once no turn runs', when: 'quiet' },
    });
    expect(await ask('POST', '/office/restart', { when: 'now' })).toEqual({
      status: 202,
      body: { message: 'Restarting now', when: 'now' },
    });
    expect(restart.mock.calls).toEqual([['quiet'], ['now']]);
    const wrong = await ask('POST', '/office/restart', { when: 'later' });
    expect(wrong.status).toBe(400);
    expect(restart).toHaveBeenCalledTimes(2);
  });

  it('goes on as it is when the saved settings do not load', async () => {
    const restart = vi.fn(() => {
      throw new ConfigurationError('port must be a number');
    });
    const ask = await office({ daemon: { restart } });
    const { status, body } = await ask('POST', '/office/restart');
    expect(status).toBe(409);
    expect(body.error.message).toMatch(
      /keeps running as it is: port must be a number/
    );
  });

  it('passes on why the daemon refuses', async () => {
    const refuse = () => {
      throw new ConflictError('No restart is waiting');
    };
    const ask = await office({
      daemon: { restart: refuse, cancelRestart: refuse },
    });
    for (const method of ['POST', 'DELETE']) {
      const { status, body } = await ask(method, '/office/restart');
      expect(status).toBe(409);
      expect(body.error.message).toBe('No restart is waiting');
    }
  });

  it('is called off', async () => {
    const cancelRestart = vi.fn();
    const ask = await office({ daemon: { cancelRestart } });
    expect((await ask('DELETE', '/office/restart')).body).toEqual({
      message: 'Restart called off',
    });
    expect(cancelRestart).toHaveBeenCalledOnce();
  });

  it('is refused by an office nothing can start again', async () => {
    const ask = await office({ daemon: {} });
    for (const method of ['POST', 'DELETE']) {
      const { status, body } = await ask(method, '/office/restart');
      expect(status).toBe(409);
      expect(body.error.message).toContain('cannot restart itself');
    }
  });
});

it('answers before it stops, with what to wait for', async () => {
  const stop = vi.fn();
  const ask = await office({ daemon: { stop }, shutdownSeconds: () => 45 });
  expect(await ask('POST', '/office/stop')).toEqual({
    status: 200,
    body: {
      message: 'Stopping daemon...',
      pid: process.pid,
      shutdownSeconds: 45,
    },
  });
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
});

it("shows the log's end, then only what is new", async () => {
  const logsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-log-'));
  const writer = new LogWriter(logsDir, 30);
  try {
    ['one', 'two', 'three'].forEach(line => writer.write(line));
    const ask = await office({ logsDir });
    const { body } = await ask('GET', '/office/logs?lines=2');
    expect(body.lines).toEqual(['two', 'three']);
    writer.write('four');
    const after = `/office/logs?after=${body.cursor}`;
    expect((await ask('GET', after)).body.lines).toEqual(['four']);

    for (const query of ['lines=0', 'lines=1001', 'after=../../etc/passwd']) {
      expect((await ask('GET', `/office/logs?${query}`)).status).toBe(400);
    }
  } finally {
    writer.close();
    fs.rmSync(logsDir, { recursive: true, force: true });
  }
});

it('shows what the examination finds', async () => {
  const checks = [{ name: 'disk', status: 'warn', message: 'Almost full' }];
  const ask = await office({ diagnose: async () => checks });
  expect((await ask('GET', '/office/doctor')).body).toEqual({ checks });
});

it("pages the CEO's queue", async () => {
  const message = (id: string) => ({
    id,
    type: 'PEER_MESSAGE',
    sender: 'worker:w1',
    payload: { markdown: id },
    priority: 1,
    createdAt: `2026-01-01T00:00:0${id}.000Z`,
  });
  const queue = ['1', '2', '3'].map(message);
  const ask = await office({ ceo: { getMessageQueue: async () => queue } });
  const first = await ask('GET', '/office/ceo/queue?limit=2');
  expect(first.body.items).toEqual(queue.slice(0, 2));
  const next = encodeURIComponent(first.body.nextCursor);
  const rest = await ask('GET', `/office/ceo/queue?limit=2&cursor=${next}`);
  expect(rest.body.items).toEqual(queue.slice(2));
  expect(rest.body.nextCursor).toBeUndefined();
});

it('reports the usage of a project since a date', async () => {
  const report = vi.fn(async () => ({
    totals: {},
    groups: [],
  }));
  const ask = await office({ usage: { report } });
  await ask('GET', '/usage');
  await ask('GET', '/usage?project=p1&since=2026-01-02T00:00:00%2B01:00');
  expect(report.mock.calls).toEqual([
    [{ projectId: undefined, since: undefined }],
    [{ projectId: 'p1', since: '2026-01-01T23:00:00.000Z' }],
  ]);
  expect((await ask('GET', '/usage?since=lately')).status).toBe(400);
  expect(report).toHaveBeenCalledTimes(2);
});

it('describes itself to whoever is signed in', async () => {
  const ask = await office({});
  const { body } = await ask('GET', '/openapi.json');
  expect(body.openapi).toMatch(/^3\./);
  expect(Object.keys(body.paths)).toContain('/office/restart');
  expect((await ask('GET', '/openapi.json', undefined, 'no')).status).toBe(401);
});

it.each([
  ['GET', '/office/logs'],
  ['GET', '/office/doctor'],
  ['POST', '/office/stop'],
  ['POST', '/office/restart'],
  ['DELETE', '/office/restart'],
])('keeps %s %s for an admin', async (method, route) => {
  const others: Scope[] = ['read', 'interact', 'approve'];
  // Nothing is set up: a route that got further would answer 500
  const ask = await office({});
  const { status } = await ask(
    method,
    route,
    undefined,
    await access.token(others)
  );
  expect(status).toBe(403);
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import * as http from 'http';
import * as net from 'net';
import { HttpServer, HttpServerOptions } from '../../src/api/http-server';
import { InvalidTransition } from '@svanschooten/ai-office-core/lifecycle';
import {
  UnknownAddressError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import { BackendService } from '../../src/runtime/backends/backend-service';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

describe('HttpServer', () => {
  let mockDaemon: any;
  let mockOffice: any;
  let mockCEOWorker: any;
  let mockBus: any;
  let backends: BackendsStore;
  let recordEvent: ReturnType<typeof vi.fn>;
  /** What the in-use check finds. */
  let backendUses: { path: string; message: string }[] = [];
  const makeServer = (options: HttpServerOptions) =>
    new HttpServer(
      testApiDeps({
        auth: authenticator,
        daemon: mockDaemon,
        office: mockOffice,
        ceo: mockCEOWorker,
        backends,
        backendUsers: async () => backendUses,
        messageBus: mockBus,
        events: { emit: recordEvent },
      }),
      options
    );
  const project = {
    id: 'p1',
    description: 'd',
    rootDirectory: '/tmp',
    status: 'planning',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const team = { projectId: 'p1', status: 'proposed' };
  const status = {
    isActive: true,
    currentProjectId: null,
    managedTeamsCount: 0,
    activeWorkersCount: 0,
    isGenerating: false,
    scheduler: {
      maxParallelTurns: 8,
      running: [],
      standing: [],
      waiting: [],
      backends: {},
      faults: [],
      unreachable: [],
      queuedProjects: [],
    },
    sandboxes: {
      running: 0,
      waiting: 0,
      maxSandboxes: 8,
      freeMemoryMb: null,
      neededMemoryMb: 1024,
      lacks: null,
    },
    ceo: {
      name: 'Chief Executive Officer',
      backend: 'lmstudio',
      model: 'm',
      status: 'idle',
    },
  };
  const json = (method: string, body: unknown) => ({
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let server: HttpServer;
  let httpServer: Server;
  // Bound to a free port per test, so parallel runs never share a server
  let BASE_URL: string;

  let authenticator: Awaited<ReturnType<typeof testAuth>>['auth'];
  let authorization: { Authorization: string };

  beforeEach(async () => {
    const access = await testAuth();
    authenticator = access.auth;
    authorization = bearer(await access.token());
    mockDaemon = { stop: vi.fn() };
    recordEvent = vi.fn().mockResolvedValue(undefined);
    mockBus = { publish: vi.fn().mockResolvedValue(undefined) };
    backends = new BackendsStore({
      backends: {
        local: { type: 'openai', api_key: 'sk-secret', timeout: 1 },
      },
    });
    mockOffice = {
      getActiveWorkers: vi.fn().mockReturnValue(new Map()),
      getDatabase: vi.fn().mockReturnValue({
        workers: { listActive: vi.fn().mockResolvedValue([]) },
      }),
    };
    mockCEOWorker = {
      projects: {
        submitProject: vi
          .fn()
          .mockResolvedValue({ projectId: '123', projectUrl: 'url' }),
        getProject: vi.fn((id: string) => (id === 'p1' ? project : undefined)),
        listProjects: vi.fn().mockReturnValue([]),
        updateProject: vi.fn().mockResolvedValue(project),
        getProjectTeam: vi.fn().mockReturnValue(team),
        updateProjectTeam: vi.fn().mockResolvedValue(team),
      },
      proposals: { approveTeamProposal: vi.fn().mockResolvedValue(undefined) },
      inbox: {
        listInbox: vi.fn().mockResolvedValue([]),
        respondToInbox: vi.fn().mockResolvedValue(undefined),
      },
      getStatus: vi.fn().mockReturnValue(status),
      getExecutionStatus: vi.fn().mockResolvedValue({
        configured: 'auto',
        available: false,
        reason: 'No execution runner available',
      }),
      getMessageQueue: vi.fn().mockReturnValue([]),
      getActiveWorkers: vi.fn().mockReturnValue(new Map()),
    };
    server = makeServer({
      workspaceRoots: ['/tmp'],
    });
    httpServer = await new Promise<Server>(resolve => {
      const s = server.getApp().listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = httpServer.address() as AddressInfo;
    BASE_URL = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await new Promise<void>(resolve => httpServer.close(() => resolve()));
  });

  it('should initialize correctly', () => {
    expect(server).toBeDefined();
  });

  const api = (path: string, init?: RequestInit) =>
    fetch(`${BASE_URL}/api/v1${path}`, {
      ...init,
      headers: { ...authorization, ...init?.headers },
    });
  const errorOf = async (response: Response) =>
    ((await response.json()) as { error: { code: string; message: string } })
      .error;

  it('should handle status request', async () => {
    const response = await api('/office/status');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ...status,
      ceo: { ...status.ceo, queueDepth: 0 },
    });
    expect(mockCEOWorker.getStatus).toHaveBeenCalled();
  });

  it("counts the CEO's queue in the status", async () => {
    mockCEOWorker.getMessageQueue.mockReturnValue([{ id: 'a' }, { id: 'b' }]);
    const response = await api('/office/status');
    expect((await response.json()).ceo).toEqual({
      ...status.ceo,
      queueDepth: 2,
    });
  });

  it('should report the execution sandbox status', async () => {
    const response = await api('/office/execution');

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      available: false,
      configured: 'auto',
    });
  });

  it('should handle project submission', async () => {
    const response = await api(
      '/projects',
      json('POST', { description: 'test', rootDirectory: '/tmp' })
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      projectId: '123',
      projectUrl: 'url',
    });
    expect(mockCEOWorker.projects.submitProject).toHaveBeenCalledWith({
      description: 'test',
      name: undefined,
      // On a Mac a link
      rootDirectory: fs.realpathSync('/tmp'),
    });
  });

  it('answers 404 for a project that does not exist', async () => {
    for (const [method, path] of [
      ['GET', '/projects/nope'],
      ['GET', '/projects/nope/team'],
      ['DELETE', '/projects/nope'],
      ['POST', '/projects/nope/resume'],
    ] as const) {
      const response = await api(path, { method });
      expect(response.status).toBe(404);
      expect((await errorOf(response)).code).toBe('not_found');
    }
  });

  it('only lets a team patch change its status', async () => {
    const patch = (body: unknown) =>
      api('/projects/p1/team', json('PATCH', body));

    const rejected = await patch({ projectId: 'other', status: 'planning' });
    expect(rejected.status).toBe(400);
    expect((await errorOf(rejected)).message).toContain('projectId');
    expect((await patch({ status: 42 })).status).toBe(400);
    expect(mockCEOWorker.projects.updateProjectTeam).not.toHaveBeenCalled();

    const ok = await patch({ status: 'approved' });
    expect(ok.status).toBe(200);
    expect(mockCEOWorker.projects.updateProjectTeam).toHaveBeenCalledWith(
      'p1',
      {
        status: 'approved',
      }
    );
  });

  it('answers 409 when a lifecycle transition is not allowed', async () => {
    mockCEOWorker.projects.updateProjectTeam.mockRejectedValueOnce(
      new InvalidTransition('team', 'proposed', 'move to active:')
    );
    const response = await api(
      '/projects/p1/team',
      json('PATCH', { status: 'active' })
    );
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toMatchObject({
      code: 'invalid_transition',
      message: expect.stringContaining('team that is proposed'),
    });
  });

  it('answers 400 for a team status that does not exist', async () => {
    mockCEOWorker.projects.updateProjectTeam.mockRejectedValueOnce(
      new ValidationError('status', 'must be one of proposed, approved')
    );
    const response = await api(
      '/projects/p1/team',
      json('PATCH', { status: 'staffed' })
    );
    expect(response.status).toBe(400);
  });

  it('answers 409 when an inbox answer is not a valid transition', async () => {
    mockCEOWorker.inbox.respondToInbox.mockRejectedValue(
      new InvalidTransition('team', 'active', 'approve')
    );
    const response = await api(
      '/inbox/m1/respond',
      json('POST', { response: 'yes' })
    );
    expect(response.status).toBe(409);
  });

  it('does not show what went wrong inside', async () => {
    mockCEOWorker.getStatus.mockImplementation(() => {
      throw new Error('secret detail');
    });
    const response = await api('/office/status');
    expect(response.status).toBe(500);
    expect(await errorOf(response)).toEqual({
      code: 'internal_error',
      message: 'Internal Server Error',
    });
  });

  it('should handle team approval', async () => {
    const response = await api('/projects/p1/team-proposal/approve', {
      method: 'POST',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(mockCEOWorker.proposals.approveTeamProposal).toHaveBeenCalledWith(
      'p1',
      {
        budget: undefined,
      }
    );
  });

  it('refuses a body that is not JSON, rather than ignoring it', async () => {
    const response = await api('/projects/p1/team-proposal/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: '{"budget":{"cost":1}}',
    });
    expect(response.status).toBe(415);
    expect(mockCEOWorker.proposals.approveTeamProposal).not.toHaveBeenCalled();
  });

  it('refuses a body or a query a route does not take', async () => {
    const body = await api('/projects/p1/pause', json('POST', { now: true }));
    expect(body.status).toBe(400);
    expect((await api('/office/status?verbose=1')).status).toBe(400);
  });

  it('should handle worker queue request', async () => {
    const queued = {
      id: 'm1',
      type: 'EXECUTE_TASK',
      sender: 'ceo',
      payload: {},
      priority: 50,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const mockWorker = {
      getMessageQueue: vi.fn().mockResolvedValue([queued]),
      getConfig: vi.fn().mockReturnValue({ id: 'w1', name: 'Ada' }),
    };
    mockOffice.getActiveWorkers.mockReturnValue(new Map([['w1', mockWorker]]));

    const response = await api('/workers/w1/queue');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [queued] });
  });

  it('pages a list with a cursor', async () => {
    const item = (id: string) => ({
      id,
      senderId: 'ceo',
      senderName: 'CEO',
      text: id,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    mockCEOWorker.inbox.listInbox.mockResolvedValue(['c', 'a', 'b'].map(item));

    const first = await (await api('/inbox?limit=2')).json();
    expect(first.items.map((i: { id: string }) => i.id)).toEqual(['a', 'b']);
    const rest = await (
      await api(`/inbox?limit=2&cursor=${first.nextCursor}`)
    ).json();
    expect(rest).toEqual({ items: [item('c')] });
    expect((await api('/inbox?limit=0')).status).toBe(400);
    expect((await api('/inbox?cursor=%25%25')).status).toBe(400);
  });

  it('refuses a change to a resource that has changed since', async () => {
    const read = await api('/projects/p1');
    const etag = read.headers.get('etag')!;
    expect(etag).toBeTruthy();
    const unchanged = await new Promise<number>(resolve => {
      http.get(
        `${BASE_URL}/api/v1/projects/p1`,
        { headers: { ...authorization, 'If-None-Match': etag } },
        res => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
    });
    expect(unchanged).toBe(304);

    const patch = (ifMatch: string) =>
      api('/projects/p1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'If-Match': ifMatch },
        body: JSON.stringify({ name: 'n' }),
      });
    const stale = await patch('"old"');
    expect(stale.status).toBe(412);
    expect((await errorOf(stale)).code).toBe('precondition_failed');
    expect(mockCEOWorker.projects.updateProject).not.toHaveBeenCalled();

    const ok = await patch(etag);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('etag')).toBeTruthy();
  });

  it('lets only one of two changes from the same version through', async () => {
    let current = { ...project };
    mockCEOWorker.projects.getProject.mockImplementation(() => current);
    mockCEOWorker.projects.updateProject.mockImplementation(
      async (_id: string, update: object) => {
        await new Promise(r => setTimeout(r, 20));
        current = { ...current, ...update };
        return current;
      }
    );
    const etag = (await api('/projects/p1')).headers.get('etag')!;
    const answers = await Promise.all(
      ['a', 'b'].map(name =>
        api('/projects/p1', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'If-Match': etag },
          body: JSON.stringify({ name }),
        })
      )
    );
    expect(answers.map(a => a.status).sort()).toEqual([200, 412]);
  });

  it('should handle inbox request', async () => {
    const response = await api('/inbox');
    expect(response.status).toBe(200);
    expect(mockCEOWorker.inbox.listInbox).toHaveBeenCalled();
  });

  it('sends a message as the user', async () => {
    const message = { to: 'ceo', subject: 'Test', markdown: 'Test message' };
    const response = await api('/messages', json('POST', message));

    expect(response.status).toBe(202);
    expect(mockBus.publish).toHaveBeenCalledWith({
      ...message,
      intent: 'inform',
      from: 'user',
      id: expect.any(String),
      createdAt: expect.any(String),
    });
  });

  it('does not let a client choose who a message is from', async () => {
    for (const body of [
      { to: 'ceo', subject: 's', markdown: 'm', from: 'ceo' },
      { to: 'user', subject: 's', markdown: 'm' },
    ]) {
      const response = await api('/messages', json('POST', body));
      expect(response.status).toBe(400);
    }
    expect(mockBus.publish).not.toHaveBeenCalled();
  });

  it('answers 422 to a message nobody can receive', async () => {
    mockBus.publish.mockRejectedValue(
      new UnknownAddressError('worker:nobody', 'no such worker')
    );
    const response = await api(
      '/messages',
      json('POST', { to: 'worker:nobody', subject: 's', markdown: 'm' })
    );
    expect(response.status).toBe(422);
  });

  it('lists staff requests by status and project', async () => {
    const request = {
      id: 's1',
      projectId: 'p1',
      positionId: 'tester',
      count: 1,
      reason: 'Someone must test',
      requestedBy: 'ceo',
      lead: false,
      status: 'proposed',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const list = vi.fn().mockResolvedValue([request]);
    mockOffice.getDatabase.mockReturnValue({ staffRequests: { list } });

    const response = await api('/staff-requests?status=proposed&project=p1');

    expect(response.status).toBe(200);
    expect((await response.json()).items).toEqual([request]);
    expect(list).toHaveBeenCalledWith({ status: 'proposed', projectId: 'p1' });
    expect((await api('/staff-requests?status=maybe')).status).toBe(400);
  });

  it('lists backends without their secrets', async () => {
    const response = await api('/backends');
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.items[0]).toMatchObject({ id: 'local', has_api_key: true });
    expect(JSON.stringify(body)).not.toContain('sk-secret');
  });

  it('audits mutations, but not reads', async () => {
    await api('/office/status');
    await api('/projects/p1/team-proposal/approve?token=secret', {
      method: 'POST',
    });
    await vi.waitFor(() => expect(recordEvent).toHaveBeenCalledTimes(1));
    expect(recordEvent).toHaveBeenCalledWith({
      type: 'api.mutation',
      actor: 'api',
      projectId: 'p1',
      data: {
        method: 'POST',
        path: '/api/v1/projects/p1/team-proposal/approve',
        route: '/projects/:id/team-proposal/approve',
        resourceId: 'p1',
        status: 400,
        token: 'test',
        tokenId: expect.any(String),
      },
    });
  });

  it('lists the models of a backend and tests it', async () => {
    vi.spyOn(BackendService.prototype, 'listModels').mockResolvedValue([
      { id: 'gpt-4o', name: 'gpt-4o', provider: 'openai' },
    ]);
    const models = await api('/backends/local/models');
    expect(models.status).toBe(200);
    expect(await models.json()).toEqual({
      items: [{ id: 'gpt-4o', name: 'gpt-4o', provider: 'openai' }],
    });
    const test = await api('/backends/local/test', { method: 'POST' });
    expect(await test.json()).toMatchObject({ ok: true, modelCount: 1 });
    expect((await api('/backends/nope/models')).status).toBe(404);
    vi.restoreAllMocks();
  });

  it('records backend changes without their values', async () => {
    await api('/backends/local', json('PATCH', { api_key: 'sk-new' }));
    await vi.waitFor(() =>
      expect(recordEvent).toHaveBeenCalledWith({
        type: 'config.updated',
        actor: 'api',
        data: { file: 'backends.yaml', key: 'local', action: 'update' },
      })
    );
    expect(JSON.stringify(recordEvent.mock.calls)).not.toContain('sk-new');
  });

  it('adds a backend, and refuses unknown fields', async () => {
    const add = (body: unknown) => api('/backends', json('POST', body));
    expect((await add({ id: 'x', type: 'ollama', nope: 1 })).status).toBe(400);
    expect((await add({ id: 'x', type: 'ollama' })).status).toBe(201);
    expect((await add({ id: 'x', type: 'ollama' })).status).toBe(409);
    expect(backends.get('x')).toEqual({ type: 'ollama', timeout: 30000 });
  });

  it('removes a backend only while nothing uses it', async () => {
    const remove = (id: string) => api(`/backends/${id}`, { method: 'DELETE' });
    backendUses = [{ path: 'workers.w1', message: 'Ada uses it' }];

    const refused = await remove('local');
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: {
        code: 'conflict',
        details: [{ path: 'workers.w1', message: 'Ada uses it' }],
      },
    });
    expect(backends.get('local')).toBeDefined();

    backendUses = [];
    expect((await remove('local')).status).toBe(200);
    expect(backends.get('local')).toBeUndefined();
    expect((await remove('local')).status).toBe(404);
    await vi.waitFor(() =>
      expect(recordEvent).toHaveBeenCalledWith({
        type: 'config.updated',
        actor: 'api',
        data: { file: 'backends.yaml', key: 'local', action: 'remove' },
      })
    );
  });

  it('should handle 404', async () => {
    for (const path of ['/non-existent', '/projects', '/teams/approve']) {
      const response = await fetch(`${BASE_URL}${path}`);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: { code: 'not_found', message: 'Not Found' },
      });
    }
  });

  describe('network lockdown', () => {
    function rawGet(pathname: string, host: string): Promise<number> {
      const { port } = httpServer.address() as AddressInfo;
      return new Promise((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port, path: pathname, headers: { Host: host } },
          res => {
            res.resume();
            resolve(res.statusCode ?? 0);
          }
        );
        req.on('error', reject);
        req.end();
      });
    }

    it('serves /health without data', async () => {
      const response = await fetch(`${BASE_URL}/health`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok' });
    });

    const port = () => (httpServer.address() as AddressInfo).port;

    it('answers 421 for an unexpected Host header', async () => {
      expect(await rawGet('/api/v1/office/status', 'evil.example')).toBe(421);
      expect(await rawGet('/health', `evil.example:${port()}`)).toBe(421);
    });

    it('accepts loopback Host headers, with or without port', async () => {
      expect(await rawGet('/health', `localhost:${port()}`)).toBe(200);
      expect(await rawGet('/health', '127.0.0.1')).toBe(200);
      expect(await rawGet('/health', `[::1]:${port()}`)).toBe(200);
    });

    it('answers 421 when the Host port is not the port we listen on', async () => {
      const wrong = port() === 5300 ? 5301 : 5300;
      expect(await rawGet('/health', `localhost:${wrong}`)).toBe(421);
      expect(await rawGet('/health', `[::1]:${wrong}`)).toBe(421);
    });

    it('always accepts the bound address as a Host name', async () => {
      const other = makeServer({
        host: '192.168.1.10',
      });
      const s = await new Promise<Server>(resolve => {
        const l = other.getApp().listen(0, '127.0.0.1', () => resolve(l));
      });
      const { port: p } = s.address() as AddressInfo;
      const status = await new Promise<number>(resolve => {
        http
          .get(
            {
              host: '127.0.0.1',
              port: p,
              path: '/health',
              headers: { Host: `192.168.1.10:${p}` },
            },
            res => {
              res.resume();
              resolve(res.statusCode ?? 0);
            }
          )
          .end();
      });
      await new Promise<void>(resolve => s.close(() => resolve()));
      expect(status).toBe(200);
    });

    it('PATCH cannot move a project outside the workspace roots', async () => {
      for (const body of [
        { rootDirectory: '/etc' },
        { rootDirectory: '/tmp/../etc' },
        { status: 'executing' },
        { id: 'other' },
        { name: 5 },
      ]) {
        const response = await fetch(`${BASE_URL}/api/v1/projects/p1`, {
          method: 'PATCH',
          headers: { ...authorization, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        expect(response.status).toBe(400);
      }
      expect(mockCEOWorker.projects.updateProject).not.toHaveBeenCalled();

      const ok = await fetch(`${BASE_URL}/api/v1/projects/p1`, {
        method: 'PATCH',
        headers: { ...authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'n', rootDirectory: '/tmp/x' }),
      });
      expect(ok.status).toBe(200);
      expect(mockCEOWorker.projects.updateProject).toHaveBeenCalledWith(
        'p1',
        { name: 'n', rootDirectory: expect.stringMatching(/\/x$/) },
        { acceptOfficeFiles: undefined }
      );
    });

    it('accepts configured extra host names', async () => {
      const other = makeServer({
        allowedHosts: ['office.lan'],
      });
      const s = await new Promise<Server>(resolve => {
        const l = other.getApp().listen(0, '127.0.0.1', () => resolve(l));
      });
      const { port } = s.address() as AddressInfo;
      const status = await new Promise<number>(resolve => {
        http
          .get(
            {
              host: '127.0.0.1',
              port,
              path: '/health',
              headers: { Host: `office.lan:${port}` },
            },
            res => {
              res.resume();
              resolve(res.statusCode ?? 0);
            }
          )
          .end();
      });
      await new Promise<void>(resolve => s.close(() => resolve()));
      expect(status).toBe(200);
    });

    it('rejects request bodies over 256kb', async () => {
      const response = await fetch(`${BASE_URL}/api/v1/projects`, {
        method: 'POST',
        headers: { ...authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: 'x'.repeat(300 * 1024),
          rootDirectory: '/tmp',
        }),
      });
      expect(response.status).toBe(413);
      expect(mockCEOWorker.projects.submitProject).not.toHaveBeenCalled();
    });

    it('rejects a rootDirectory outside the workspace roots', async () => {
      for (const rootDirectory of ['/etc', '/tmp/../etc', 'relative/dir', 5]) {
        const response = await fetch(`${BASE_URL}/api/v1/projects`, {
          method: 'POST',
          headers: { ...authorization, 'Content-Type': 'application/json' },
          body: JSON.stringify({ description: 'test', rootDirectory }),
        });
        expect(response.status).toBe(400);
      }
      expect(mockCEOWorker.projects.submitProject).not.toHaveBeenCalled();
    });

    it('binds to loopback by default', async () => {
      const probe = net.createServer();
      await new Promise<void>(r => probe.listen(0, '127.0.0.1', () => r()));
      const port = (probe.address() as AddressInfo).port;
      await new Promise<void>(r => probe.close(() => r()));

      const local = makeServer({
        port,
      });
      local.listen();
      await new Promise(r => setTimeout(r, 100));
      const address = (local as any).server.address() as AddressInfo;
      local.close();
      expect(address.address).toBe('127.0.0.1');
    });
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import * as http from 'http';
import * as net from 'net';
import { HttpServer, HttpServerOptions } from '../../src/api/http-server';
import { InvalidTransition } from '../../src/core/lifecycle';
import { ValidationError } from '../../src/core/errors';
import { BackendsStore } from '../../src/config/backends';
import { BackendService } from '../../src/runtime/backends/backend-service';

describe('HttpServer', () => {
  let mockDaemon: any;
  let mockOffice: any;
  let mockCEOWorker: any;
  let mockBus: any;
  let backends: BackendsStore;
  let recordEvent: ReturnType<typeof vi.fn>;
  const makeServer = (options: HttpServerOptions) =>
    new HttpServer(
      {
        daemon: mockDaemon,
        office: mockOffice,
        ceo: mockCEOWorker,
        backends,
        events: { emit: recordEvent },
      },
      options
    );
  let server: HttpServer;
  let httpServer: Server;
  // Bound to a free port per test, so parallel runs never share a server
  let BASE_URL: string;

  beforeEach(async () => {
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
      getMessageBus: vi.fn().mockReturnValue(mockBus),
    };
    mockCEOWorker = {
      submitProject: vi
        .fn()
        .mockResolvedValue({ projectId: '123', projectUrl: 'url' }),
      approveTeam: vi.fn().mockResolvedValue(undefined),
      updateProject: vi.fn().mockResolvedValue({}),
      updateProjectTeam: vi.fn().mockResolvedValue({ status: 'planning' }),
      getStatus: vi.fn().mockReturnValue({ isActive: true }),
      getExecutionStatus: vi.fn().mockResolvedValue({
        configured: 'auto',
        available: false,
        reason: 'No execution runner available',
      }),
      getMessageQueue: vi.fn().mockReturnValue([]),
      getActiveWorkers: vi.fn().mockReturnValue(new Map()),
      listProjects: vi.fn().mockReturnValue([]),
      listInbox: vi.fn().mockResolvedValue([]),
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

  it('should handle status request', async () => {
    const response = await fetch(`${BASE_URL}/office/status`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ isActive: true });
    expect(mockCEOWorker.getStatus).toHaveBeenCalled();
  });

  it('should report the execution sandbox status', async () => {
    const response = await fetch(`${BASE_URL}/office/execution`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ available: false, configured: 'auto' });
  });

  it('should handle project submission', async () => {
    const response = await fetch(`${BASE_URL}/projects/project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'test', rootDirectory: '/tmp' }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ projectId: '123', projectUrl: 'url' });
    expect(mockCEOWorker.submitProject).toHaveBeenCalledWith({
      description: 'test',
      name: undefined,
      rootDirectory: '/tmp',
    });
  });

  it('only lets a team patch change its status', async () => {
    const patch = (body: unknown) =>
      fetch(`${BASE_URL}/projects/p1/team`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    const rejected = await patch({ projectId: 'other', status: 'planning' });
    expect(rejected.status).toBe(400);
    expect((await rejected.json()).error).toContain('projectId');
    expect((await patch({ status: 42 })).status).toBe(400);
    expect(mockCEOWorker.updateProjectTeam).not.toHaveBeenCalled();

    const ok = await patch({ status: 'planning' });
    expect(ok.status).toBe(200);
    expect(mockCEOWorker.updateProjectTeam).toHaveBeenCalledWith('p1', {
      status: 'planning',
    });
  });

  it('answers 409 when a lifecycle transition is not allowed', async () => {
    mockCEOWorker.updateProjectTeam.mockRejectedValueOnce(
      new InvalidTransition('team', 'proposed', 'move to active:')
    );
    const response = await fetch(`${BASE_URL}/projects/p1/team`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'active' }),
    });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain('team that is proposed');
  });

  it('answers 400 for a team status that does not exist', async () => {
    mockCEOWorker.updateProjectTeam.mockRejectedValueOnce(
      new ValidationError('status', 'must be one of proposed, approved')
    );
    const response = await fetch(`${BASE_URL}/projects/p1/team`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'staffed' }),
    });
    expect(response.status).toBe(400);
  });

  it('answers 409 when an inbox answer is not a valid transition', async () => {
    mockCEOWorker.respondToInbox = vi
      .fn()
      .mockRejectedValue(new InvalidTransition('team', 'active', 'approve'));
    const response = await fetch(`${BASE_URL}/inbox/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: 'm1', response: 'yes' }),
    });
    expect(response.status).toBe(409);
  });

  it('should handle team approval', async () => {
    const response = await fetch(`${BASE_URL}/teams/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamId: 'team1' }),
    });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toEqual({ success: true });
    expect(mockCEOWorker.approveTeam).toHaveBeenCalledWith('team1');
  });

  it('should handle worker queue request', async () => {
    const mockWorker = {
      getMessageQueue: vi.fn().mockReturnValue([{ id: 'm1' }]),
      getConfig: vi.fn().mockReturnValue({ id: 'w1' }),
    };
    mockOffice.getActiveWorkers.mockReturnValue(new Map([['w1', mockWorker]]));

    const response = await fetch(`${BASE_URL}/workers/w1/queue`);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toEqual([{ id: 'm1' }]);
  });

  it('should handle inbox request', async () => {
    const response = await fetch(`${BASE_URL}/inbox`);
    expect(response.status).toBe(200);
    expect(mockCEOWorker.listInbox).toHaveBeenCalled();
  });

  it('should handle inbox publish request', async () => {
    const mockMessageBus = mockBus;

    const message = {
      id: '1',
      from: 'user',
      to: 'ceo',
      intent: 'inform',
      subject: 'Test',
      markdown: 'Test message',
      createdAt: new Date().toISOString(),
    };

    const response = await fetch(`${BASE_URL}/inbox/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
    });

    expect(response.status).toBe(204);
    expect(mockMessageBus.publish).toHaveBeenCalledWith(message);
  });

  it('should handle inbox publish request failure', async () => {
    mockBus.publish.mockRejectedValue(new Error('Bus error'));

    const response = await fetch(`${BASE_URL}/inbox/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe('Bus error');
  });

  it('lists backends without their secrets', async () => {
    const response = await fetch(`${BASE_URL}/office/backends`);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body[0]).toMatchObject({ id: 'local', has_api_key: true });
    expect(JSON.stringify(body)).not.toContain('sk-secret');
  });

  it('audits mutations, but not reads', async () => {
    await fetch(`${BASE_URL}/office/status`);
    await fetch(`${BASE_URL}/teams/approve?token=secret`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamId: 'team1' }),
    });
    await vi.waitFor(() => expect(recordEvent).toHaveBeenCalledTimes(1));
    expect(recordEvent).toHaveBeenCalledWith({
      type: 'api.mutation',
      actor: 'api',
      data: { method: 'POST', path: '/teams/approve', status: 200 },
    });
  });

  it('lists the models of a backend and tests it', async () => {
    vi.spyOn(BackendService.prototype, 'listModels').mockResolvedValue([
      { id: 'gpt-4o', name: 'gpt-4o', provider: 'openai' },
    ]);
    const models = await fetch(`${BASE_URL}/office/backends/local/models`);
    expect(models.status).toBe(200);
    expect(await models.json()).toEqual([
      { id: 'gpt-4o', name: 'gpt-4o', provider: 'openai' },
    ]);
    const test = await fetch(`${BASE_URL}/office/backends/local/test`, {
      method: 'POST',
    });
    expect(await test.json()).toMatchObject({ ok: true, modelCount: 1 });
    const missing = await fetch(`${BASE_URL}/office/backends/nope/models`);
    expect(missing.status).toBe(404);
    vi.restoreAllMocks();
  });

  it('records backend changes without their values', async () => {
    await fetch(`${BASE_URL}/office/backends/local`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: 'sk-new' }),
    });
    await vi.waitFor(() =>
      expect(recordEvent).toHaveBeenCalledWith({
        type: 'config.updated',
        actor: 'api',
        data: { file: 'backends.yaml', key: 'local', action: 'update' },
      })
    );
    expect(JSON.stringify(recordEvent.mock.calls)).not.toContain('sk-new');
  });

  it('should handle 404', async () => {
    const response = await fetch(`${BASE_URL}/non-existent`);
    const body = await response.json();
    expect(response.status).toBe(404);
    expect(body).toEqual({ error: 'Not Found' });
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
      expect(await rawGet('/office/status', 'evil.example')).toBe(421);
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
        const response = await fetch(`${BASE_URL}/projects/p1`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        expect(response.status).toBe(400);
      }
      expect(mockCEOWorker.updateProject).not.toHaveBeenCalled();

      const ok = await fetch(`${BASE_URL}/projects/p1`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'n', rootDirectory: '/tmp/x' }),
      });
      expect(ok.status).toBe(200);
      expect(mockCEOWorker.updateProject).toHaveBeenCalledWith('p1', {
        name: 'n',
        rootDirectory: expect.stringMatching(/\/x$/),
      });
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
      const response = await fetch(`${BASE_URL}/projects/project`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: 'x'.repeat(300 * 1024),
          rootDirectory: '/tmp',
        }),
      });
      expect(response.status).toBe(413);
      expect(mockCEOWorker.submitProject).not.toHaveBeenCalled();
    });

    it('rejects a rootDirectory outside the workspace roots', async () => {
      for (const rootDirectory of ['/etc', '/tmp/../etc', 'relative/dir', 5]) {
        const response = await fetch(`${BASE_URL}/projects/project`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ description: 'test', rootDirectory }),
        });
        expect(response.status).toBe(400);
      }
      expect(mockCEOWorker.submitProject).not.toHaveBeenCalled();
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

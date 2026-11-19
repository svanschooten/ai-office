import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { HttpServer } from '../../src/daemon/http-server';

describe('HttpServer', () => {
  let mockDaemon: any;
  let mockOffice: any;
  let mockCEOWorker: any;
  let server: HttpServer;
  let httpServer: Server;
  // Bound to a free port per test, so parallel runs never share a server
  let BASE_URL: string;

  beforeEach(async () => {
    mockDaemon = {
      submitProject: vi
        .fn()
        .mockResolvedValue({ projectId: '123', projectUrl: 'url' }),
      stop: vi.fn(),
    };
    mockOffice = {
      listBackends: vi.fn().mockReturnValue([]),
      approveTeam: vi.fn().mockResolvedValue({ success: true }),
      getActiveWorkers: vi.fn().mockReturnValue(new Map()),
      listInbox: vi.fn().mockResolvedValue([]),
    };
    mockCEOWorker = {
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
    server = new HttpServer(mockDaemon, mockOffice, mockCEOWorker);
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
    expect(mockDaemon.submitProject).toHaveBeenCalledWith({
      description: 'test',
      name: undefined,
      rootDirectory: '/tmp',
    });
  });

  it('should handle team approval', async () => {
    mockCEOWorker.approveTeam = vi.fn().mockResolvedValue({ success: true });
    const response = await fetch(`${BASE_URL}/teams/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamId: 'team1' }),
    });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toEqual({ success: true });
    expect(mockOffice.approveTeam).toHaveBeenCalledWith('team1');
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
    expect(mockOffice.listInbox).toHaveBeenCalled();
  });

  it('should handle inbox publish request', async () => {
    const mockMessageBus = {
      publish: vi.fn().mockResolvedValue(undefined),
    };
    mockOffice.getMessageBus = vi.fn().mockReturnValue(mockMessageBus);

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
    const mockMessageBus = {
      publish: vi.fn().mockRejectedValue(new Error('Bus error')),
    };
    mockOffice.getMessageBus = vi.fn().mockReturnValue(mockMessageBus);

    const response = await fetch(`${BASE_URL}/inbox/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe('Bus error');
  });

  it('should handle inbox publish when bus is not initialized', async () => {
    mockOffice.getMessageBus = vi.fn().mockReturnValue(undefined);

    const response = await fetch(`${BASE_URL}/inbox/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toBe('Message Bus not initialized');
  });

  it('should handle 404', async () => {
    const response = await fetch(`${BASE_URL}/non-existent`);
    const body = await response.json();
    expect(response.status).toBe(404);
    expect(body).toEqual({ error: 'Not Found' });
  });
});

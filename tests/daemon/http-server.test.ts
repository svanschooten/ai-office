import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { HttpServer } from '../../src/daemon/http-server';

describe('HttpServer', () => {
  let mockDaemon: any;
  let mockOffice: any;
  let mockCEOWorker: any;
  let server: HttpServer;
  const PORT = 5301;
  const BASE_URL = `http://localhost:${PORT}`;

  beforeEach(() => {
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
      getMessageQueue: vi.fn().mockReturnValue([]),
      getActiveWorkers: vi.fn().mockReturnValue(new Map()),
      listProjects: vi.fn().mockReturnValue([]),
      listInbox: vi.fn().mockResolvedValue([]),
    };
    server = new HttpServer(mockDaemon, mockOffice, mockCEOWorker, PORT);
    server.listen();
  });

  afterEach(() => {
    server.close();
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

  it('should handle 404', async () => {
    const response = await fetch(`${BASE_URL}/non-existent`);
    const body = await response.json();
    expect(response.status).toBe(404);
    expect(body).toEqual({ error: 'Not Found' });
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DaemonClient, clientOptionsFromEnv } from '../../src/api/client';
import * as http from 'http';
import { EventEmitter } from 'events';

vi.mock('http');

describe('DaemonClient', () => {
  let client: DaemonClient;

  beforeEach(() => {
    client = new DaemonClient();
    vi.clearAllMocks();
  });

  it('reads the daemon address from the environment', () => {
    expect(
      clientOptionsFromEnv({ AI_OFFICE_HOST: '::1', AI_OFFICE_PORT: '6000' })
    ).toMatchObject({ host: '::1', port: 6000 });
    expect(clientOptionsFromEnv({})).toMatchObject({
      host: undefined,
      port: undefined,
    });
  });

  it('should check if daemon is running', async () => {
    const mockReq = new EventEmitter() as any;
    mockReq.end = vi.fn();

    vi.mocked(http.request).mockImplementation((options, callback) => {
      const mockRes = new EventEmitter() as any;
      mockRes.statusCode = 200;
      setTimeout(() => {
        callback!(mockRes);
        mockRes.emit('data', JSON.stringify({ isActive: true }));
        mockRes.emit('end');
      }, 0);
      return mockReq;
    });

    const isRunning = await client.isRunning();
    expect(isRunning).toBe(true);
    expect(http.request).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/api/v1/health', method: 'GET' }),
      expect.any(Function)
    );
  });

  it('should return false if daemon is not running', async () => {
    const mockReq = new EventEmitter() as any;
    mockReq.end = vi.fn();

    vi.mocked(http.request).mockImplementation(() => {
      setTimeout(() => {
        mockReq.emit('error', new Error('Connection refused'));
      }, 0);
      return mockReq;
    });

    const isRunning = await client.isRunning();
    expect(isRunning).toBe(false);
  });

  it('should submit a project', async () => {
    const mockReq = new EventEmitter() as any;
    mockReq.end = vi.fn();
    mockReq.write = vi.fn();

    vi.mocked(http.request).mockImplementation((options, callback) => {
      const mockRes = new EventEmitter() as any;
      mockRes.statusCode = 200;
      setTimeout(() => {
        callback!(mockRes);
        mockRes.emit('data', JSON.stringify({ projectId: 'project-123' }));
        mockRes.emit('end');
      }, 0);
      return mockReq;
    });

    const result = await client.submitProject({
      description: 'test project',
      rootDirectory: process.cwd(),
    });
    expect(result.projectId).toBe('project-123');
    expect(http.request).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/api/v1/projects', method: 'POST' }),
      expect.any(Function)
    );
    expect(mockReq.write).toHaveBeenCalledWith(
      JSON.stringify({
        description: 'test project',
        rootDirectory: process.cwd(),
      })
    );
  });

  it('should approve a team proposal', async () => {
    const mockReq = new EventEmitter() as any;
    mockReq.end = vi.fn();
    mockReq.write = vi.fn();

    vi.mocked(http.request).mockImplementation((options, callback) => {
      const mockRes = new EventEmitter() as any;
      mockRes.statusCode = 200;
      setTimeout(() => {
        callback!(mockRes);
        mockRes.emit('data', JSON.stringify({ success: true }));
        mockRes.emit('end');
      }, 0);
      return mockReq;
    });

    const result = await client.approveTeamProposal('p1');
    expect(result.success).toBe(true);
    expect(http.request).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/api/v1/projects/p1/team-proposal/approve',
        method: 'POST',
      }),
      expect.any(Function)
    );
    expect(mockReq.write).toHaveBeenCalledWith(JSON.stringify({}));
  });

  it('should respond to an inbox message', async () => {
    const mockReq = new EventEmitter() as any;
    mockReq.end = vi.fn();
    mockReq.write = vi.fn();

    vi.mocked(http.request).mockImplementation((options, callback) => {
      const mockRes = new EventEmitter() as any;
      mockRes.statusCode = 204;
      setTimeout(() => {
        callback!(mockRes);
        mockRes.emit('end');
      }, 0);
      return mockReq;
    });

    const result = await client.respondToInbox('msg-123', 'Response text');
    expect(result.success).toBe(true);
    expect(http.request).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/api/v1/inbox/msg-123/respond',
        method: 'POST',
      }),
      expect.any(Function)
    );
    expect(mockReq.write).toHaveBeenCalledWith(
      JSON.stringify({ response: 'Response text' })
    );
  });

  /** Answer each request with the next of `responses`. */
  const answer = (...responses: { status: number; body: unknown }[]) => {
    const paths: string[] = [];
    vi.mocked(http.request).mockImplementation((options, callback) => {
      paths.push((options as http.RequestOptions).path as string);
      const request = new EventEmitter() as any;
      request.end = vi.fn();
      request.write = vi.fn();
      const response = responses.shift()!;
      const res = new EventEmitter() as any;
      res.statusCode = response.status;
      setTimeout(() => {
        callback!(res);
        res.emit('data', JSON.stringify(response.body));
        res.emit('end');
      }, 0);
      return request;
    });
    return paths;
  };

  it('follows a list to its last page', async () => {
    const paths = answer(
      { status: 200, body: { items: [{ id: 'a' }], nextCursor: 'next' } },
      { status: 200, body: { items: [{ id: 'b' }] } }
    );
    expect(await client.listProjects()).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(paths).toEqual([
      '/api/v1/projects?limit=200',
      '/api/v1/projects?limit=200&cursor=next',
    ]);
  });

  it('reports the message and code of an error', async () => {
    answer({
      status: 409,
      body: { error: { code: 'invalid_transition', message: 'Not now' } },
    });
    await expect(client.pauseProject('p1')).rejects.toMatchObject({
      message: 'Not now',
      status: 409,
      code: 'invalid_transition',
    });
  });
});

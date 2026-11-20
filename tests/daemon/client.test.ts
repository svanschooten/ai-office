import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DaemonClient, clientOptionsFromEnv } from '../../src/daemon/client';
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
    ).toEqual({ host: '::1', port: 6000 });
    expect(clientOptionsFromEnv({})).toEqual({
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
      expect.objectContaining({ path: '/health', method: 'GET' }),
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
      expect.objectContaining({ path: '/projects/project', method: 'POST' }),
      expect.any(Function)
    );
    expect(mockReq.write).toHaveBeenCalledWith(
      JSON.stringify({
        description: 'test project',
        rootDirectory: process.cwd(),
      })
    );
  });

  it('should approve a team', async () => {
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

    const result = await client.approveTeam('team-123');
    expect(result.success).toBe(true);
    expect(http.request).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/teams/approve', method: 'POST' }),
      expect.any(Function)
    );
    expect(mockReq.write).toHaveBeenCalledWith(
      JSON.stringify({ teamId: 'team-123' })
    );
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
      expect.objectContaining({ path: '/inbox/respond', method: 'POST' }),
      expect.any(Function)
    );
    expect(mockReq.write).toHaveBeenCalledWith(
      JSON.stringify({ messageId: 'msg-123', response: 'Response text' })
    );
  });
});

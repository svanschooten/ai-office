import { describe, it, expect, beforeEach, vi } from 'vitest';
import { HttpServer } from '../../src/daemon/http-server';
import * as http from 'http';

describe('HttpServer', () => {
  let mockDaemon: any;
  let mockOffice: any;
  let mockCEOWorker: any;
  let server: HttpServer;

  beforeEach(() => {
    mockDaemon = {
      submitProject: vi.fn().mockResolvedValue({ projectId: '123', projectUrl: 'url' }),
      stop: vi.fn(),
    };
    mockOffice = {
      listBackends: vi.fn().mockReturnValue([]),
    };
    mockCEOWorker = {
      getStatus: vi.fn().mockReturnValue({ isActive: true }),
      getMessageQueue: vi.fn().mockReturnValue([]),
      getActiveWorkers: vi.fn().mockReturnValue(new Map()),
      listProjects: vi.fn().mockReturnValue([]),
      listInbox: vi.fn().mockResolvedValue([]),
    };
    server = new HttpServer(mockDaemon, mockOffice, mockCEOWorker, 5301);
  });

  it('should initialize correctly', () => {
    expect(server).toBeDefined();
  });

  it('should handle status request', async () => {
    const mockReq = { method: 'GET', url: '/status' } as http.IncomingMessage;
    const mockRes = {
      writeHead: vi.fn(),
      end: vi.fn(),
    } as unknown as http.ServerResponse;

    // @ts-ignore
    await server.handleRequest(mockReq, mockRes);

    expect(mockCEOWorker.getStatus).toHaveBeenCalled();
    expect(mockRes.writeHead).toHaveBeenCalledWith(200, { 'Content-Type': 'application/json' });
  });

  it('should handle project submission', async () => {
    const mockReq = {
        method: 'POST',
        url: '/project',
        on: vi.fn((event, cb) => {
            if (event === 'data') cb(Buffer.from(JSON.stringify({ description: 'test', rootDirectory: '/tmp' })));
            if (event === 'end') cb();
        })
    } as unknown as http.IncomingMessage;
    const mockRes = {
      writeHead: vi.fn(),
      end: vi.fn(),
    } as unknown as http.ServerResponse;

    // @ts-ignore
    await server.handleRequest(mockReq, mockRes);

    expect(mockDaemon.submitProject).toHaveBeenCalledWith({
      description: 'test',
      name: undefined,
      rootDirectory: '/tmp',
    });
    expect(mockRes.writeHead).toHaveBeenCalledWith(200, { 'Content-Type': 'application/json' });
  });
});

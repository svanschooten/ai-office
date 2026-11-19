import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Daemon } from '../../src/daemon/daemon';
import { CEOWorker } from '../../src/orchestration/ceo/agent';
import * as fs from 'fs';
import * as http from 'http';

vi.mock('../../src/orchestration/ceo/agent', () => ({
  CEOWorker: {
    getInstance: vi.fn().mockReturnValue({
      start: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn().mockResolvedValue(undefined),
      getStatus: vi.fn().mockReturnValue({ isActive: true }),
      submitProject: vi.fn().mockResolvedValue('task-1'),
      listProjects: vi.fn().mockReturnValue([]),
      listInbox: vi.fn().mockResolvedValue([]),
    }),
  },
}));

vi.mock('../../src/data/config/loader', () => ({
  loadGlobalConfig: vi.fn().mockReturnValue({
    data_directory: './test-data',
  }),
  loadBackendsConfig: vi.fn().mockReturnValue({ backends: {} }),
}));

vi.mock('../../src/data/database/office', () => ({
  OfficeDatabase: class {
    initializeSchema = vi.fn().mockResolvedValue(undefined);
    addToInbox = vi.fn().mockResolvedValue(undefined);
    getAllProjects = vi.fn().mockResolvedValue([]);
    close = vi.fn().mockResolvedValue(undefined);
  },
}));

vi.mock('fs', () => ({
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  readFileSync: vi.fn(),
  unlinkSync: vi.fn(),
}));

describe('Daemon', () => {
  let daemon: Daemon;

  beforeEach(() => {
    vi.clearAllMocks();
    daemon = new Daemon();
  });

  it('should start correctly', async () => {
    vi.mocked(fs.existsSync).mockReturnValue(false);

    // Mock server.listen
    const listenSpy = vi
      .spyOn(http.Server.prototype, 'listen')
      .mockImplementation((_port, _host, cb: any) => {
        if (cb) cb();
        return {} as any;
      });

    await daemon.start();

    expect(fs.writeFileSync).toHaveBeenCalledWith(
      expect.stringContaining('daemon.pid'),
      expect.any(String)
    );
    expect(listenSpy).toHaveBeenCalled();
  });

  it('should fail if another instance is running', async () => {
    vi.mocked(fs.existsSync).mockReturnValue(true);
    vi.mocked(fs.readFileSync).mockReturnValue('12345');

    // Mock process.kill to return true (process exists)
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true as any);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });

    await expect(daemon.start()).rejects.toThrow('exit');
    expect(killSpy).toHaveBeenCalledWith(12345, 0);
  });

  it('should overwrite stale PID file', async () => {
    vi.mocked(fs.existsSync).mockReturnValue(true);
    vi.mocked(fs.readFileSync).mockReturnValue('12345');

    // Mock process.kill to throw error (process doesn't exist)
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw new Error('no process');
    });
    vi.spyOn(http.Server.prototype, 'listen').mockImplementation(
      (_port, _host, cb: any) => {
        if (cb) cb();
        return {} as any;
      }
    );

    await daemon.start();
    expect(fs.writeFileSync).toHaveBeenCalledWith(
      expect.stringContaining('daemon.pid'),
      expect.any(String)
    );
  });

  it('should remove the PID file and exit 1 when stopping fails', async () => {
    const ceo = CEOWorker.getInstance() as any;
    ceo.stop.mockRejectedValueOnce(new Error('worker hung'));
    vi.mocked(fs.existsSync).mockReturnValue(true);
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as any);

    await expect(daemon.stop()).resolves.toBeUndefined();

    expect(fs.unlinkSync).toHaveBeenCalledWith(
      expect.stringContaining('daemon.pid')
    );
    expect(exitSpy).toHaveBeenCalledWith(1);
    exitSpy.mockRestore();
  });
});

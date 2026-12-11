import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Daemon } from '../src/daemon';
import { createOffice } from '../src/composition';
import { getConfigDir } from '@ai-office/core/paths';

vi.mock('../src/composition', () => ({
  createOffice: vi.fn(),
}));

const officeApp = () => ({
  start: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn().mockResolvedValue(undefined),
  quiesce: vi.fn().mockResolvedValue(undefined),
  checkBackends: vi.fn().mockResolvedValue(undefined),
  events: { emit: vi.fn().mockResolvedValue(undefined) },
});

describe('Daemon', () => {
  let home: string;
  let pidFile: string;
  let app: {
    start: any;
    stop: any;
    quiesce: any;
    checkBackends: any;
    events: any;
  };
  let exitSpy: any;

  const config = () =>
    ({
      paths: { pidFile, dataDir: path.join(home, 'data'), home },
    }) as any;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-daemon-'));
    pidFile = path.join(home, 'daemon.pid');
    app = officeApp();
    vi.mocked(createOffice).mockReturnValue(app as any);
    exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as any);
    vi.spyOn(process, 'on').mockImplementation((() => process) as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('builds the office with itself as the stop handler', () => {
    const daemon = new Daemon(config());
    expect(createOffice).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ daemon })
    );
  });

  it('writes the PID file and starts the office', async () => {
    await new Daemon(config()).start();
    expect(fs.readFileSync(pidFile, 'utf8')).toBe(String(process.pid));
    expect(fs.existsSync(path.join(home, 'data'))).toBe(true);
    expect(app.start).toHaveBeenCalled();
  });

  it('fails if another instance is running', async () => {
    fs.writeFileSync(pidFile, '12345');
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true as any);
    await expect(new Daemon(config()).start()).rejects.toThrow('exit 1');
    expect(killSpy).toHaveBeenCalledWith(12345, 0);
    expect(app.start).not.toHaveBeenCalled();
  });

  it('overwrites a stale PID file', async () => {
    fs.writeFileSync(pidFile, '12345');
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw new Error('no process');
    });
    await new Daemon(config()).start();
    expect(fs.readFileSync(pidFile, 'utf8')).toBe(String(process.pid));
  });

  it('removes the PID file and exits 1 when the office fails to start', async () => {
    app.start.mockRejectedValueOnce(new Error('boom'));
    await expect(new Daemon(config()).start()).rejects.toThrow('exit 1');
    expect(fs.existsSync(pidFile)).toBe(false);
  });

  it('removes the PID file and exits 1 when stopping fails', async () => {
    app.stop.mockRejectedValueOnce(new Error('worker hung'));
    exitSpy.mockImplementation((() => undefined) as any);
    fs.writeFileSync(pidFile, '1');

    await expect(new Daemon(config()).stop()).resolves.toBeUndefined();

    expect(fs.existsSync(pidFile)).toBe(false);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  describe('restarting', () => {
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 200 && !check(); i++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      expect(check()).toBe(true);
    };

    it('waits for the turns, then runs a new office in this process', async () => {
      const daemon = new Daemon(config());
      let quiet!: () => void;
      app.quiesce.mockReturnValue(new Promise<void>(r => (quiet = r)));
      const next = officeApp();
      vi.mocked(createOffice).mockReturnValue(next as any);

      daemon.restart('quiet');
      await until(() => app.quiesce.mock.calls.length > 0);
      expect(app.events.emit).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'office.restarting',
          data: { when: 'quiet' },
        })
      );
      expect(app.stop).not.toHaveBeenCalled();

      quiet();
      await until(() => next.events.emit.mock.calls.length > 0);
      expect(app.stop).toHaveBeenCalled();
      expect(next.start).toHaveBeenCalled();
      expect(next.events.emit).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'office.restarted' })
      );
      expect(daemon.office).toBe(next);
      expect(createOffice).toHaveBeenLastCalledWith(
        expect.objectContaining({ paths: expect.objectContaining({ home }) }),
        expect.objectContaining({ daemon })
      );
    });

    it('stops waiting when asked to restart now', async () => {
      const daemon = new Daemon(config());
      let hurried: Promise<unknown> | undefined;
      app.quiesce.mockImplementation((hurry: Promise<unknown>) => {
        hurried = hurry;
        return hurry;
      });
      vi.mocked(createOffice).mockReturnValue(officeApp() as any);

      daemon.restart('quiet');
      await until(() => hurried !== undefined);
      daemon.restart('now');
      await until(() => app.stop.mock.calls.length > 0);
    });

    it('refuses settings that do not load, and keeps running', () => {
      const daemon = new Daemon(config());
      fs.mkdirSync(getConfigDir(home), { recursive: true });
      fs.writeFileSync(
        path.join(getConfigDir(home), 'config.yaml'),
        'scheduler: { max_parallel_turns: -1 }'
      );
      expect(() => daemon.restart('now')).toThrow();
      expect(app.quiesce).not.toHaveBeenCalled();
      expect(app.stop).not.toHaveBeenCalled();
    });
  });
});

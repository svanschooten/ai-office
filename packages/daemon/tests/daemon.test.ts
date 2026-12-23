import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Daemon } from '../src/daemon';
import { createOffice } from '../src/composition';
import { lockHome } from '../src/home-lock';
import { getConfigDir } from '@ai-office/core/paths';

vi.mock('../src/composition', () => ({
  createOffice: vi.fn(),
}));

const officeApp = () => ({
  start: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn().mockResolvedValue(undefined),
  quiesce: vi.fn().mockResolvedValue(undefined),
  checkBackends: vi.fn().mockResolvedValue(undefined),
  accept: vi.fn(),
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
    accept: any;
    events: any;
  };
  let exitSpy: any;

  const config = () =>
    ({
      paths: {
        pidFile,
        lockFile: path.join(home, 'daemon.lock'),
        dataDir: path.join(home, 'data'),
        home,
      },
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

  it('fails if another instance is running, and leaves its files alone', async () => {
    const other = await lockHome(path.join(home, 'daemon.lock'));
    fs.writeFileSync(pidFile, '12345');
    const said = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    await expect(new Daemon(config()).start()).rejects.toThrow('exit 1');
    expect(said).toHaveBeenCalledWith(
      'Daemon: Another instance is already running (PID: 12345).\n'
    );
    expect(app.start).not.toHaveBeenCalled();
    expect(fs.readFileSync(pidFile, 'utf8')).toBe('12345');
    other!.release();
  });

  it.each([
    ['this very process, as in a container', String(process.pid)],
    ['another program that runs', String(process.ppid)],
    ['nothing', 'rubbish'],
  ])('starts when a left PID file names %s', async (_what, content) => {
    fs.writeFileSync(pidFile, content);
    await new Daemon(config()).start();
    expect(app.start).toHaveBeenCalled();
    expect(fs.readFileSync(pidFile, 'utf8')).toBe(String(process.pid));
  });

  it('lets another daemon start once this one failed to', async () => {
    app.start.mockRejectedValueOnce(new Error('boom'));
    await expect(new Daemon(config()).start()).rejects.toThrow('exit 1');
    await new Daemon(config()).start();
    expect(app.start).toHaveBeenCalledTimes(2);
  });

  it('says so when the lock cannot be made', async () => {
    fs.mkdirSync(path.join(home, 'daemon.lock'));
    const said = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    await expect(new Daemon(config()).start()).rejects.toThrow('exit 1');
    expect(said).toHaveBeenCalledWith(
      expect.stringContaining('Could not lock')
    );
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
      expect(next.checkBackends).toHaveBeenCalled();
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
    const saveConfig = (text: string) => {
      fs.mkdirSync(getConfigDir(home), { recursive: true });
      fs.writeFileSync(path.join(getConfigDir(home), 'config.yaml'), text);
    };

    it('starts with the settings saved while it waited for turns', async () => {
      const daemon = new Daemon(config());
      let quiet!: () => void;
      app.quiesce.mockReturnValue(new Promise<void>(r => (quiet = r)));
      const next = officeApp();
      vi.mocked(createOffice).mockReturnValue(next as any);

      daemon.restart('quiet');
      await until(() => app.quiesce.mock.calls.length > 0);
      saveConfig('max_total_workers: 7\n');
      quiet();
      await until(() => next.start.mock.calls.length > 0);
      expect(createOffice).toHaveBeenLastCalledWith(
        expect.objectContaining({
          global: expect.objectContaining({ max_total_workers: 7 }),
        }),
        expect.anything()
      );
    });

    it('calls the restart off when the settings saved meanwhile do not load', async () => {
      const daemon = new Daemon(config());
      let quiet!: () => void;
      app.quiesce.mockReturnValue(new Promise<void>(r => (quiet = r)));

      daemon.restart('quiet');
      await until(() => app.quiesce.mock.calls.length > 0);
      saveConfig('scheduler: { max_parallel_turns: -1 }');
      quiet();
      await until(() => app.accept.mock.calls.length > 0);
      expect(app.stop).not.toHaveBeenCalled();
      expect(app.events.emit).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'office.restart_cancelled',
          data: expect.objectContaining({ reason: 'invalid_settings' }),
        })
      );
      // And a new one can be asked for
      saveConfig('{}\n');
      app.quiesce.mockResolvedValue(undefined);
      vi.mocked(createOffice).mockReturnValue(officeApp() as any);
      daemon.restart('now');
      await until(() => app.stop.mock.calls.length > 0);
    });

    it('calls off a restart that waits for turns, when asked', async () => {
      const daemon = new Daemon(config());
      expect(() => daemon.cancelRestart()).toThrow('No restart is waiting');
      app.quiesce.mockImplementation((hurry: Promise<unknown>) => hurry);

      daemon.restart('quiet');
      await until(() => app.quiesce.mock.calls.length > 0);
      daemon.cancelRestart();
      await until(() => app.accept.mock.calls.length > 0);
      expect(app.stop).not.toHaveBeenCalled();
      expect(app.events.emit).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'office.restart_cancelled',
          data: { reason: 'asked' },
        })
      );
      expect(() => daemon.cancelRestart()).toThrow('No restart is waiting');
    });

    it('cannot call off a restart that goes now', async () => {
      const daemon = new Daemon(config());
      let stopped!: () => void;
      app.stop.mockReturnValue(new Promise<void>(r => (stopped = r)));
      vi.mocked(createOffice).mockReturnValue(officeApp() as any);
      daemon.restart('now');
      expect(() => daemon.cancelRestart()).toThrow('already restarting');
      await until(() => app.stop.mock.calls.length > 0);
      stopped();
    });
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Daemon } from '../src/daemon';
import { createOffice } from '../src/composition';
import { lockHome } from '../src/home-lock';
import { getConfigDir } from '@svanschooten/ai-office-core/paths';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { ServerConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import {
  readLastSettings,
  saveLastSettings,
} from '../src/runtime/last-settings';
import { proposeServer } from '../src/runtime/server-trial';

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

  it('stops in order when it is told to while it starts', async () => {
    exitSpy.mockImplementation((() => undefined) as any);
    const heard = () =>
      vi.mocked(process.on).mock.calls.find(([on]) => on === 'SIGTERM')?.[1];
    app.start.mockImplementation(async () => {
      (heard() as () => void)();
      expect(app.stop).not.toHaveBeenCalled();
    });
    await new Daemon(config()).start();
    expect(app.stop).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(pidFile)).toBe(false);
    expect(exitSpy).toHaveBeenCalledWith(0);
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

    describe('with new server settings from a client', () => {
      const file = () => path.join(getConfigDir(home), 'config.yaml');
      const port = () => vi.mocked(createOffice).mock.lastCall![0].server.port;
      const server = (value: object) => ServerConfigSchema.parse(value);

      /** Runs on 5400, and restarts with the 5500 a client saved. */
      const restarted = async (trialMs?: number) => {
        loadOfficeConfig({ home });
        saveConfig('server: { port: 5400 }\n');
        vi.mocked(createOffice).mockImplementation(((
          config: any,
          options: any
        ) => {
          const made = officeApp();
          made.start.mockImplementation(async () =>
            options.running(config.global)
          );
          return made;
        }) as any);
        const daemon = new Daemon(loadOfficeConfig({ home }), { trialMs });
        await daemon.start();
        proposeServer(home, {
          running: server({ port: 5400 }),
          was: server({ port: 5400 }),
          written: { port: 5400 },
          next: server({ port: 5500 }),
        });
        saveConfig('server: { port: 5500 }\n');
        daemon.restart('now');
        await until(
          () => port() === 5500 && daemon.serverTrial() !== undefined
        );
        return daemon;
      };
      const lastPort = () => readLastSettings(home)!.server.port;

      it('comes back to the old ones when nobody keeps them', async () => {
        const daemon = await restarted(60);
        // A stop now would not make them the ones to go back to
        expect(lastPort()).toBe(5400);
        await until(() => port() === 5400);
        await until(() => lastPort() === 5400);
        expect(vi.mocked(createOffice).mock.lastCall![1]!.serverUndone).toBe(
          true
        );
        expect(fs.readFileSync(file(), 'utf8')).toContain('5400');
        expect(daemon.serverTrial()).toBeUndefined();
      });

      it('comes back also when the file does not load by then', async () => {
        const daemon = await restarted(300);
        saveConfig('server: { port: "private" oops\n');
        await until(() => port() === 5400);
        expect(
          vi.mocked(createOffice).mock.lastCall![1]!.refused
        ).toBeDefined();
        expect(exitSpy).not.toHaveBeenCalled();
        // Corrected, the new ones are tried again, not just taken
        saveConfig('server: { port: 5500 }\n');
        await until(() => {
          daemon.restart('now');
          return port() === 5500 && daemon.serverTrial() !== undefined;
        });
      });

      it('comes back also when another file does not load by then', async () => {
        const daemon = await restarted(300);
        const before = daemon.office;
        const backends = path.join(getConfigDir(home), 'backends.yaml');
        const text = fs.readFileSync(backends, 'utf8');
        fs.writeFileSync(backends, 'backends: "private" oops\n');
        await until(() => port() === 5400);
        await until(() => lastPort() === 5400);
        expect(daemon.office).not.toBe(before);
        expect(before.accept).not.toHaveBeenCalled();
        const [config, options] = vi.mocked(createOffice).mock.lastCall!;
        expect(config.global.server.port).toBe(5400);
        expect(options!.serverUndone).toBe(true);
        expect(fs.readFileSync(file(), 'utf8')).toContain('5400');
        expect(daemon.serverTrial()).toBeUndefined();
        expect(exitSpy).not.toHaveBeenCalled();
        // It can restart again once that file is corrected
        fs.writeFileSync(backends, text);
        const { length } = vi.mocked(createOffice).mock.calls;
        await until(() => {
          daemon.restart('now');
          return vi.mocked(createOffice).mock.calls.length > length;
        });
        expect(port()).toBe(5400);
      });

      it('does not say that the old ones are back when the file was edited meanwhile', async () => {
        await restarted(300);
        saveConfig('server: { port: 5600 }\n');
        await until(() => port() === 5600);
        expect(vi.mocked(createOffice).mock.lastCall![1]!.serverUndone).toBe(
          false
        );
      });

      it('is on trial from a cold start too, and says so', async () => {
        loadOfficeConfig({ home });
        proposeServer(home, {
          running: server({ port: 5400 }),
          was: server({ port: 5400 }),
          written: { port: 5400 },
          next: server({ port: 5500 }),
        });
        saveConfig('server: { port: 5500 }\n');
        const daemon = new Daemon(loadOfficeConfig({ home }));
        await daemon.start();
        expect(vi.mocked(createOffice).mock.lastCall![1]!.serverOnTrial).toBe(
          true
        );
        expect(app.events.emit).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'office.started',
            data: { trial_until: daemon.serverTrial() },
          })
        );
        expect(daemon.serverTrial()).toBeDefined();
        daemon.keepServer();
      });

      it('stays once they are kept', async () => {
        const daemon = await restarted(200);
        daemon.keepServer();
        expect(lastPort()).toBe(5500);
        expect(() => daemon.undoServer()).toThrow('on trial');
        await new Promise(resolve => setTimeout(resolve, 400));
        expect(port()).toBe(5500);
        // Nor is it a trial again after the next restart
        daemon.restart('now');
        const { length } = vi.mocked(createOffice).mock.calls;
        await until(() => vi.mocked(createOffice).mock.calls.length > length);
        expect(daemon.serverTrial()).toBeUndefined();
      });

      it('goes back at once when asked, also from a restart that waits', async () => {
        const daemon = await restarted();
        vi.mocked(daemon.office.quiesce).mockImplementation(
          async hurry => void (await hurry)
        );
        daemon.restart('quiet');
        await until(
          () => vi.mocked(daemon.office.quiesce).mock.calls.length > 0
        );
        daemon.undoServer();
        expect(() => daemon.keepServer()).toThrow('on trial');
        expect(() => daemon.cancelRestart()).toThrow('already restarting');
        await until(() => port() === 5400);
      });

      it('is no trial when the file was edited since', async () => {
        const daemon = await restarted();
        daemon.keepServer();
        saveConfig('server: { port: 5600 }\n');
        daemon.restart('now');
        await until(() => port() === 5600);
        expect(daemon.serverTrial()).toBeUndefined();
      });
    });

    describe('with settings it cannot start with', () => {
      // Makes the home folder's other files
      beforeEach(() => void loadOfficeConfig({ home }));

      it('goes back to the previous settings when it cannot start with the new ones', async () => {
        saveConfig('server: { port: 5400 }\nmax_total_workers: 5\n');
        const openLog = vi.fn();
        const daemon = new Daemon(loadOfficeConfig({ home }), { openLog });
        saveLastSettings(home, loadOfficeConfig({ home }).global);
        const failing = officeApp();
        failing.start.mockRejectedValue(new Error('port in use'));
        const next = officeApp();
        vi.mocked(createOffice)
          .mockReturnValueOnce(failing as any)
          .mockReturnValueOnce(next as any);
        // As an office writes it once: without it, loading adds it
        const text =
          'server: { port: 80 }\nmax_total_workers: 7\nkept_models: {}\n';
        saveConfig(text);

        daemon.restart('now');
        await until(() => next.events.emit.mock.calls.length > 0);
        expect(failing.stop).toHaveBeenCalled();
        expect(daemon.office).toBe(next);
        expect(next.events.emit).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'office.restarted',
            data: { refused: ['server'], error: 'port in use' },
          })
        );
        // Only what is read at startup goes back, and the file is left alone
        const [config, options] = vi.mocked(createOffice).mock.lastCall!;
        expect(config.server.port).toBe(5400);
        expect(config.global.max_total_workers).toBe(7);
        expect(options!.refused!.saved!.server!.port).toBe(80);
        expect(
          fs.readFileSync(path.join(getConfigDir(home), 'config.yaml'), 'utf8')
        ).toBe(text);
        expect(openLog).toHaveBeenCalledTimes(3);
      });

      it('goes back as well when the log cannot be written', async () => {
        saveConfig('{}\n');
        saveLastSettings(home, loadOfficeConfig({ home }).global);
        saveConfig('log_directory: /nowhere\n');
        const openLog = vi.fn((config: any) => {
          if (config.global.log_directory === '/nowhere')
            throw new Error('EACCES');
        });
        const daemon = new Daemon(loadOfficeConfig({ home }), { openLog });
        await daemon.start();
        expect(
          vi.mocked(createOffice).mock.lastCall![1]!.refused
        ).toMatchObject({
          keys: ['log_directory'],
          error: 'EACCES',
        });
        expect(app.events.emit).toHaveBeenCalledWith({
          type: 'office.started',
          actor: 'system',
          data: { refused: ['log_directory'], error: 'EACCES' },
        });
      });

      it('starts with a file that still has the data_directory of before', async () => {
        saveConfig('{}\n');
        saveLastSettings(home, loadOfficeConfig({ home }).global);
        saveConfig('data_directory: /nowhere\n');
        await new Daemon(loadOfficeConfig({ home })).start();
        expect(
          vi.mocked(createOffice).mock.lastCall![1]!.refused
        ).toBeUndefined();
        expect(exitSpy).not.toHaveBeenCalled();
      });

      it('exits when the settings are not the cause', async () => {
        saveConfig('{}\n');
        const daemon = new Daemon(loadOfficeConfig({ home }));
        saveLastSettings(home, loadOfficeConfig({ home }).global);
        const failing = officeApp();
        failing.start.mockRejectedValue(new Error('disk full'));
        vi.mocked(createOffice).mockReturnValue(failing as any);
        const built = vi.mocked(createOffice).mock.calls.length;
        exitSpy.mockImplementation((() => undefined) as any);
        daemon.restart('now');
        await until(() => exitSpy.mock.calls.length > 0);
        expect(exitSpy).toHaveBeenCalledWith(1);
        expect(vi.mocked(createOffice).mock.calls.length).toBe(built + 1);
      });
    });
  });
});

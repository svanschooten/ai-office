import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Daemon } from '../src/daemon';
import { createOffice } from '../src/composition';

vi.mock('../src/composition', () => ({
  createOffice: vi.fn(),
}));

describe('Daemon', () => {
  let home: string;
  let pidFile: string;
  let app: { start: any; stop: any; checkBackends: any };
  let exitSpy: any;

  const config = () =>
    ({
      paths: { pidFile, dataDir: path.join(home, 'data') },
    }) as any;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-daemon-'));
    pidFile = path.join(home, 'daemon.pid');
    app = {
      start: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn().mockResolvedValue(undefined),
      checkBackends: vi.fn().mockResolvedValue(undefined),
    };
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
});

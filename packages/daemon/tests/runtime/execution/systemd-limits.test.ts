import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BwrapRunner } from '../../../src/runtime/execution/bwrap-runner';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { SystemdLimits } from '../../../src/runtime/execution/systemd-limits';
import { bwrapWorks, execConfig, tempDir } from './helpers';

const config = { memory_mb: 300, cpus: 0.5, pids: 40 };

describe.skipIf(process.platform !== 'linux')('limits by systemd', () => {
  let dir: string;
  let server: net.Server | undefined;
  let now: number;

  beforeEach(() => {
    dir = tempDir('limits');
    now = 0;
  });
  afterEach(async () => {
    await stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const start = () =>
    new Promise<void>(resolve => {
      server = net.createServer(line => line.destroy());
      server.listen(`${dir}/private`, resolve);
    });
  const stop = () =>
    new Promise<void>(resolve => {
      if (server === undefined) return resolve();
      server.close(() => resolve());
      server = undefined;
    });
  /** A systemd-run that logs its arguments and says what `script` prints. */
  const limits = (script: string) => {
    const binary = path.join(dir, 'systemd-run');
    fs.writeFileSync(
      binary,
      `#!/bin/sh\necho "$*" >> '${dir}/calls'\n${script}\n`,
      { mode: 0o755 }
    );
    return new SystemdLimits(config, binary, `${dir}/private`, () => now);
  };
  const calls = () =>
    fs.existsSync(`${dir}/calls`)
      ? fs
          .readFileSync(`${dir}/calls`, 'utf8')
          .split('\n')
          .filter(line => line.includes('--scope')).length
      : 0;
  const ALL = 'echo "memory 314572800\ncpu 50000\npids 40"';

  it('are those of the settings, and asked for once', async () => {
    await start();
    const found = limits(ALL);

    const { enter, problem } = await found.find();
    await found.find();

    expect(problem).toBeUndefined();
    expect(enter).toEqual(
      expect.arrayContaining([
        '--scope',
        '--property=MemoryMax=300M',
        '--property=MemorySwapMax=0',
        '--property=CPUQuota=50%',
        '--property=TasksMax=40',
      ])
    );
    expect(enter.at(-1)).toBe('--');
    expect(calls()).toBe(1);
  });

  it('come and go with the systemd of the user', async () => {
    const found = limits(ALL);
    expect(await found.find()).toEqual({
      enter: [],
      problem: expect.stringMatching(
        /no memory, CPU or pids limits.*isn't running/
      ),
    });
    expect(calls()).toBe(0);

    await start();
    expect((await found.find()).enter).not.toEqual([]);
    await stop();
    expect((await found.find()).enter).toEqual([]);
  });

  it('say which one systemd does not keep', async () => {
    await start();
    const { enter, problem } = await limits(
      'echo "memory 314572800\ncpu max\npids 40"'
    ).find();
    expect(enter).not.toEqual([]);
    expect(problem).toMatch(/no CPU limits/);
  });

  it('are none where the kernel keeps none of them', async () => {
    await start();
    expect(await limits('exit 0').find()).toEqual({
      enter: [],
      problem: expect.stringMatching(/no memory, CPU or pids limits/),
    });
  });

  it('work with an older systemd', async () => {
    await start();
    const { enter, problem } = await limits(
      `case "$*" in *expand-environment*) exit 1;; esac\n${ALL}`
    ).find();
    expect(problem).toBeUndefined();
    expect(enter.join(' ')).not.toMatch(/expand-environment|OOMPolicy/);
  });

  it('are tried again a while after they failed', async () => {
    await start();
    const found = limits(
      `[ -e '${dir}/ok' ] || { echo 'no bus' >&2; exit 1; }\n${ALL}`
    );
    expect((await found.find()).problem).toContain('no bus');
    fs.writeFileSync(`${dir}/ok`, '');
    expect((await found.find()).enter).toEqual([]);
    now = 30_000;
    expect((await found.find()).problem).toBeUndefined();
  });
});

/** Whether this computer can set them; CI says that it must. */
async function works(): Promise<boolean> {
  if (!bwrapWorks()) return false;
  const { problem } = await new SystemdLimits(config).find();
  if (problem !== undefined && process.env.AI_OFFICE_REQUIRE_LIMITS === 'true')
    throw new Error(`AI_OFFICE_REQUIRE_LIMITS is set, but ${problem}`);
  return problem === undefined;
}

describe.skipIf(!(await works()))('limits by systemd on this host', () => {
  let workspace: string;
  beforeEach(() => {
    workspace = tempDir('limited');
  });
  afterEach(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const sh = (script: string, network?: 'egress') =>
    new BwrapRunner(execConfig({ memory_mb: 64, pids: 20 })).run({
      cmd: 'sh',
      args: ['-c', script],
      workspace,
      timeoutMs: 20_000,
      ...(network ? { network } : {}),
    });

  it('end a program that takes too much memory', async () => {
    // What it writes to /tmp is memory too
    const result = await sh('head -c 200000000 /dev/zero | tail -c 199999999');
    expect(result.stderr).toMatch(/memory limit of 64 MB/);
    expect(result.exitCode).toBe(137);
  }, 30_000);

  it('stop a program that starts too many others', async () => {
    const { stdout, stderr } = await sh(
      'for i in $(seq 60); do sleep 3 & done; echo went on'
    );
    expect(`${stdout}${stderr}`).toMatch(/fork/i);
  }, 30_000);

  it('leave other runs as they are, with dollar signs too', async () => {
    const result = await sh('a=b; echo "$a ${a}"; exit 3');
    expect(result).toMatchObject({ stdout: 'b b\n', stderr: '', exitCode: 3 });
  }, 30_000);

  it('are in the status of the office', async () => {
    const status = await new ExecutionService(
      execConfig({ runner: 'bwrap' })
    ).status();
    expect(status.available).toBe(true);
    expect(status.reason).toBeUndefined();
  }, 30_000);
});

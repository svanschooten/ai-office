/** `office shortcut`, the script it leaves in WSL, and staying with an office. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFile, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { EXIT } from '../src/errors';
import { stay } from '../src/stay';
import { launcherScript, REMOVE_SCRIPT, shortcutScript } from '../src/windows';
import { runCli } from '../../../tests/helpers/cli';

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "ai-office's shortcut-"));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

/** A program on a PATH of its own; returns that folder. */
function program(name: string, script: string): string {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, {
    mode: 0o755,
  });
  return bin;
}

describe.skipIf(process.platform !== 'linux')('office shortcut', () => {
  const launcher = () => path.join(home, 'windows-start.sh');
  /** What PowerShell was given, in the words it was written in. */
  const given = () =>
    Buffer.from(
      fs.readFileSync(path.join(home, 'given'), 'utf8').trim(),
      'base64'
    ).toString('utf16le');
  const shortcut = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    runCli(['office', 'shortcut', ...args], {
      home,
      env: {
        PATH:
          program(
            'powershell.exe',
            // Its last argument is the script
            'for last; do :; done; echo "$last" > "$(dirname "$0")/../given"; echo "C:\\AI.Office.lnk"'
          ) + ':/usr/bin:/bin',
        WSL_DISTRO_NAME: 'Ubuntu-22.04',
        ...env,
      },
    });

  it('makes one that starts and opens the office, and removes it', async () => {
    const made = await shortcut([]);
    expect({ code: made.code, err: made.err }).toEqual({
      code: EXIT.ok,
      err: '',
    });
    expect(made.out).toContain('C:\\AI.Office.lnk');
    expect(given()).toContain(
      `'-d Ubuntu-22.04 --cd ~ -- "${launcher().replace(/'/g, "''")}" open --start --stay'`
    );
    expect(given()).toContain('Remove-Item $startup');
    expect(fs.statSync(launcher()).mode & 0o777).toBe(0o700);

    await shortcut(['--at-sign-in']);
    expect(given()).toContain('start --web --stay');
    expect(given()).not.toContain('Remove-Item $startup');

    expect((await shortcut(['--remove'])).out).toContain('Removed C:\\');
    expect(given()).toContain(REMOVE_SCRIPT);
    expect(fs.existsSync(launcher())).toBe(false);
  });

  it('is for WSL only, and says why Windows refused', async () => {
    const elsewhere = await shortcut([], { WSL_DISTRO_NAME: '' });
    expect(elsewhere.code).toBe(EXIT.usage);
    expect(elsewhere.err).toContain('office service install');
    const none = await shortcut([], { PATH: path.join(home, 'none') });
    expect(none.err).toContain('powershell.exe is not on the PATH');
    const bin = path.join(home, 'refusing');
    fs.renameSync(
      program('powershell.exe', 'echo "wsl --update" >&2; exit 1'),
      bin
    );
    expect(
      (await shortcut([], { PATH: `${bin}:/usr/bin:/bin` })).err
    ).toContain('Windows refused: wsl --update');
    // Showing it asks nothing of Windows
    expect((await shortcut(['--print'], { PATH: bin })).code).toBe(EXIT.ok);
  });

  it('takes no name that would end up as something else', () => {
    const settings = { distro: 'Ubuntu', launcher: '/a', atSignIn: false };
    for (const wrong of [
      { distro: 'My Linux' },
      { distro: "x'; exit" },
      { launcher: '/a/$(id)' },
      { launcher: '/a"b' },
    ]) {
      expect(() => shortcutScript({ ...settings, ...wrong })).toThrow(
        "can't name"
      );
    }
  });

  it('runs the CLI with its keys, and shows what goes wrong', async () => {
    const said = path.join(home, 'said');
    const bin = program(
      'powershell.exe',
      `printf %s "$AI_OFFICE_SAID" > '${said.replace(/'/g, `'\\''`)}'`
    );
    const cli = path.join(home, 'cli.js');
    fs.writeFileSync(
      cli,
      `require('fs').writeFileSync(process.env.AI_OFFICE_HOME + '/ran', process.env.MY_KEY + process.argv.slice(2).join());
       if (process.argv[2] === 'fail') { console.error('it "broke" $HOME'); process.exit(4) }`
    );
    fs.writeFileSync(path.join(home, 'environment'), 'MY_KEY=secret\n');
    fs.writeFileSync(
      launcher(),
      launcherScript({
        node: process.execPath,
        cli,
        home,
        path: `${bin}:/usr/bin:/bin`,
      }),
      { mode: 0o700 }
    );
    const run = promisify(execFile);
    await run(launcher(), ['open', '--start']);
    expect(fs.readFileSync(path.join(home, 'ran'), 'utf8')).toBe(
      'secretopen,--start'
    );
    expect(fs.existsSync(said)).toBe(false);
    await expect(run(launcher(), ['fail'])).rejects.toMatchObject({ code: 1 });
    expect(fs.readFileSync(said, 'utf8')).toBe('it "broke" $HOME');
  });
});

describe('staying', () => {
  const never = new AbortController().signal;
  const quick = { pollMs: 5, goneMs: 100 };

  it('lasts until the office is gone for longer than a restart', async () => {
    // Runs, is away for a moment, runs again and stops
    const runs = [true, true, false, false, true, false];
    let asked = 0;
    const ended = await stay(
      home,
      async () => runs[asked++] ?? false,
      never,
      quick
    );
    expect(ended).toBe('stopped');
    expect(asked).toBeGreaterThan(runs.length);
  });

  it('goes on after the PC slept', async () => {
    const real = Date.now;
    let slept = 0;
    let asked = 0;
    const clock = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => real() + slept);
    const stop = new AbortController();
    try {
      const runs = async () => {
        asked++;
        // Hours pass before the next check
        if (asked === 2) setTimeout(() => (slept = 8 * 3_600_000), 1);
        if (asked === 6) stop.abort();
        return true;
      };
      await stay(home, runs, stop.signal, quick);
      expect(slept).toBeGreaterThan(0);
      expect(asked).toBe(6);
    } finally {
      clock.mockRestore();
    }
  });

  it('is done by one at a time, for each office', async () => {
    const stop = new AbortController();
    const first = stay(home, async () => true, stop.signal, quick);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(await stay(home, async () => true, never, quick)).toBe('another');
    const other = stay(`${home}2`, async () => false, never, quick);
    expect(await other).toBe('stopped');
    stop.abort();
    expect(await first).toBe('stopped');
    expect(await stay(home, async () => false, never, quick)).toBe('stopped');
  });

  it.skipIf(process.platform === 'win32')(
    'is done by one on a Mac too, also after one was killed',
    async () => {
      // Short, as a Mac takes no long path for a socket
      const tmp = fs.mkdtempSync('/tmp/stay-');
      vi.stubEnv('TMPDIR', tmp);
      const { platform } = process;
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      const held = () => fs.readdirSync(tmp);
      const stop = new AbortController();
      try {
        const first = stay(home, async () => true, stop.signal, quick);
        await vi.waitFor(() => expect(held()).toHaveLength(1));
        const [name] = held();
        expect(await stay(home, async () => true, never, quick)).toBe(
          'another'
        );
        stop.abort();
        await first;
        expect(held()).toEqual([]);

        // A killed process leaves its socket, with nobody behind it
        spawnSync(process.execPath, [
          '-e',
          `require('net').createServer().listen(${JSON.stringify(path.join(tmp, name!))}, () => process.kill(process.pid, 'SIGKILL'))`,
        ]);
        expect(held()).toHaveLength(1);
        expect(await stay(home, async () => false, never, quick)).toBe(
          'stopped'
        );
      } finally {
        stop.abort();
        Object.defineProperty(process, 'platform', { value: platform });
        vi.unstubAllEnvs();
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    }
  );
});

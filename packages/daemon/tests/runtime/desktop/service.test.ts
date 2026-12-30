import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Desktop } from '../../../src/runtime/desktop/service';
import {
  desktopEnv,
  desktopOf,
  thisSystem,
  type Command,
  type System,
} from '../../../src/runtime/desktop/system';
import type { EditorId } from '@svanschooten/ai-office-core/desktop';

let base: string;
let root: string;
let started: Command[];
let editor: EditorId | undefined;

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-')));
  root = path.join(base, 'site');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src/a, b.sh'), 'rm -rf /');
  fs.writeFileSync(path.join(base, 'outside.txt'), '');
  started = [];
  editor = undefined;
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

/** A computer with only these programs. */
const system = (has: string[], change: Partial<System> = {}): System => ({
  platform: 'linux',
  release: '6.8.0-generic',
  env: { PATH: '/bin:not/absolute', DISPLAY: ':0' },
  home: '/home/me',
  exists: file => has.includes(file),
  run: () => Promise.reject(new Error('nothing to run')),
  start: async command => started.push(command) > 0,
  ...change,
});
const desktop = (on: System) =>
  new Desktop({
    editor: () => editor,
    folder: path.join(base, 'opened'),
    system: on,
  });

/** Windows as seen from WSL, as a service sees it: without its PATH. */
const wsl = (has: string[] = []) =>
  system(['/usr/bin/wslpath', '/c/Windows/System32/notepad.exe', ...has], {
    release: '6.18.58.1-microsoft-standard-WSL2',
    env: { PATH: '/bin' },
    run: async (program, args) => {
      if (program.endsWith('cmd.exe')) {
        return Buffer.from(
          'SystemRoot=C:\\Windows\r\nLOCALAPPDATA=C:\\Users\\Zoë\\AppData\\Local\r\n',
          'utf16le'
        );
      }
      const [how, file = ''] = args;
      return Buffer.from(
        how === '-u'
          ? `${file.replace('C:', '/c').replaceAll('\\', '/')}\n`
          : `\\\\wsl.localhost\\Ubuntu${file.replaceAll('/', '\\')}\n`
      );
    },
  });
const CODE = '/c/Users/Zoë/AppData/Local/Programs/Microsoft VS Code/Code.exe';

describe('which desktop', () => {
  const why = (on: System) => {
    const found = desktopOf(on);
    return typeof found === 'object' ? found.why : found;
  };

  it('is there or not', () => {
    expect(why(system([]))).toBe('linux');
    expect(why(system([], { env: {} }))).toContain('sees no desktop');
    expect(why(system(['/.dockerenv']))).toContain('container');
    expect(why(wsl())).toBe('wsl');
    // A container on Windows runs on the same kernel
    expect(why({ ...wsl(), exists: f => f === '/.dockerenv' })).toContain(
      'container'
    );
  });

  it('gets none of the keys the office has', () => {
    expect(
      desktopEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'k', AI_OFFICE_TOKEN: 't' })
    ).toEqual({ PATH: '/bin' });
  });

  it('refuses without one, and says why', async () => {
    const none = desktop(system([], { env: {} }));
    expect(await none.state()).toMatchObject({ available: false, editors: [] });
    await expect(none.show(root)).rejects.toThrow('sees no desktop');
  });
});

describe('an editor', () => {
  it('is the first found, the one in the settings, or the one asked for', async () => {
    const on = desktop(system(['/bin/code', '/bin/kate', 'not/absolute/zed']));
    expect(await on.state()).toEqual({
      available: true,
      editor: 'vscode',
      editors: [
        { id: 'vscode', name: 'Visual Studio Code' },
        { id: 'kate', name: 'Kate' },
      ],
    });
    const file = path.join(root, 'src/a, b.sh');
    expect(await on.edit(root, 'src/a, b.sh')).toBe('Visual Studio Code');
    editor = 'kate';
    await on.edit(root, 'src/a, b.sh');
    await on.edit(root, 'src/a, b.sh', 'vscode');
    expect(started).toEqual([
      { program: '/bin/code', args: [file] },
      { program: '/bin/kate', args: [file] },
      { program: '/bin/code', args: [file] },
    ]);
    await expect(on.edit(root, 'src/a, b.sh', 'zed')).rejects.toThrow(
      'Zed was not found on this computer. Found: vscode, kate'
    );
    editor = undefined;
    await expect(desktop(system([])).edit(root, 'src/a, b.sh')).rejects.toThrow(
      'found none of the editors'
    );
  });

  it('outlives the office, where that can be asked for', async () => {
    const start = async (command: Command) => {
      started.push(command);
      return started.length > 1;
    };
    await desktop(system(['/bin/code', '/bin/systemd-run'], { start })).edit(
      root,
      'src/a, b.sh'
    );
    // Without systemd running, in the usual way
    expect(started.map(c => c.program)).toEqual([
      '/bin/systemd-run',
      '/bin/code',
    ]);
  });

  it('gets no folder, workspace, or file from elsewhere', async () => {
    fs.writeFileSync(path.join(root, 'x.Code-Workspace'), '{}');
    fs.symlinkSync(
      path.join(root, 'x.Code-Workspace'),
      path.join(root, 'ok.txt')
    );
    fs.symlinkSync(path.join(base, 'outside.txt'), path.join(root, 'out.txt'));
    fs.symlinkSync('loop', path.join(root, 'loop'));
    const on = desktop(system(['/bin/code', '/bin/nautilus']));
    for (const [file, says] of [
      ['src', 'is not a file'],
      ['x.Code-Workspace', 'would load the folders'],
      ['ok.txt', 'would load the folders'],
      ['out.txt', 'leads outside'],
      ['../outside.txt', 'leads outside'],
      ['gone.txt', 'not found'],
      ['loop', 'not found'],
    ] as const) {
      await expect(on.edit(root, file), file).rejects.toThrow(says);
    }
    await expect(on.show(root, 'out.txt')).rejects.toThrow('leads outside');
    await expect(on.show(path.join(base, 'moved'))).rejects.toThrow(
      "The project's folder not found"
    );
    expect(started).toEqual([]);
  });

  it('is found on Windows from WSL, by paths of Windows', async () => {
    const on = desktop(wsl([CODE]));
    expect((await on.state()).editors.map(e => e.id)).toEqual([
      'vscode',
      'notepad',
    ]);
    await on.edit(root, 'src/a, b.sh');
    expect(started[0]).toEqual({
      program: CODE,
      args: [
        `\\\\wsl.localhost\\Ubuntu${root.replaceAll('/', '\\')}\\src\\a, b.sh`,
      ],
    });
  });

  it('opens text of the office from a folder only its owner reads', async () => {
    const on = desktop(system(['/bin/code']));
    const link = path.join(base, 'opened/site.patch');
    await on.editText('site.patch', Buffer.from('one'));
    fs.rmSync(link);
    fs.symlinkSync(path.join(base, 'outside.txt'), link);
    await on.editText('../site.patch', Buffer.from('two'));
    expect(started[1]!.args).toEqual([link]);
    expect(fs.readFileSync(link, 'utf8')).toBe('two');
    expect(fs.statSync(link).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(path.join(base, 'outside.txt'), 'utf8')).toBe('');
  });
});

describe('the file browser', () => {
  it('is asked to show a file, else shows its folder', async () => {
    const start = async (command: Command) => {
      started.push(command);
      return !command.program.endsWith('dbus-send');
    };
    const on = desktop(system(['/bin/dbus-send', '/bin/thunar'], { start }));
    await on.show(root, 'src/a, b.sh');
    // A comma would start another file
    expect(started[0]!.args).toContain(
      `array:string:file://${root}/src/a%2C%20b.sh`
    );
    expect(started[1]).toEqual({
      program: '/bin/thunar',
      args: [path.join(root, 'src')],
    });
    started = [];
    await on.show(root);
    expect(started[1]!.args).toEqual([root]);
    await expect(desktop(system([])).show(root)).rejects.toThrow(
      'No file browser was found'
    );
  });

  it('never opens a folder of the project on macOS, which can be a program', async () => {
    fs.mkdirSync(path.join(root, 'Good.app'));
    const on = desktop(system([], { platform: 'darwin' }));
    await on.show(root, 'Good.app');
    await on.show(root);
    expect(started.map(c => c.args)).toEqual([
      ['-R', path.join(root, 'Good.app')],
      ['-a', 'Finder', root],
    ]);
  });

  it('is Explorer on Windows, but not for a path it would split', async () => {
    const on = desktop(wsl());
    fs.writeFileSync(path.join(root, 'a b.sh'), '');
    await on.show(root, 'a b.sh');
    expect(started).toEqual([
      {
        program: '/c/Windows/explorer.exe',
        args: [
          '/select,',
          `\\\\wsl.localhost\\Ubuntu${root.replaceAll('/', '\\')}\\a b.sh`,
        ],
        anyExit: true,
      },
    ]);
    await expect(on.show(root, 'src/a, b.sh')).rejects.toThrow('a comma');
  });
});

it.skipIf(process.platform === 'win32')(
  'tells whether a real program started',
  async () => {
    const { start } = thisSystem();
    const run = (program: string, args: string[], anyExit?: boolean) =>
      start({ program, args, anyExit });
    expect(await run('/bin/sh', ['-c', 'exit 0'])).toBe(true);
    expect(await run('/bin/sh', ['-c', 'exit 1'])).toBe(false);
    expect(await run('/bin/sh', ['-c', 'exit 1'], true)).toBe(true);
    expect(await run('/bin/sh', ['-c', 'sleep 1.5'])).toBe(true);
    expect(await run('/bin/not-there', [])).toBe(false);
  }
);

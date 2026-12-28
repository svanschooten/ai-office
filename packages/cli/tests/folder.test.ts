import { afterEach, beforeEach, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EXIT } from '../src/errors';
import { runCli } from '../../../tests/helpers/cli';
import { StubApi, stubApi } from '../../../tests/helpers/stub-api';

let home: string;
let api: StubApi;
let answer: object;

const folder = (change: object = {}) => ({
  path: '/home/me/code',
  parent: '/home/me',
  roots: ['/home/me'],
  folders: [],
  truncated: false,
  git: true,
  ...change,
});

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-folder-'));
  api = await stubApi(route => ({
    status: route.startsWith('POST') ? 201 : 200,
    body: answer,
  }));
});
afterEach(async () => {
  await api.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const cli = (args: string[]) =>
  runCli(['folder', ...args], { home, cwd: '/home/me', env: api.env });

it('lists folders, the projects that have one, and no more than is wrong', async () => {
  answer = folder({
    folders: [
      { name: 'old', path: '/home/me/code/old' },
      {
        name: 'shop',
        path: '/home/me/code/shop',
        project: { id: 'p1', name: 'Shop' },
      },
      { name: 'x\u001b[2Jy', path: '/home/me/code/x' },
    ],
  });
  const { code, out } = await cli(['list', 'code']);
  expect(code).toBe(EXIT.ok);
  expect(out).toContain('  old/\n  shop/  (project Shop)\n');
  expect(out).not.toContain('\u001b[2J');
  expect(out).not.toMatch(/git|case|No project/);
});

it('warns of a folder that is not a good one for a project', async () => {
  answer = folder({ git: false, caseInsensitive: true });
  const bad = await cli(['list']);
  expect(bad.out).toContain('Not a git repository');
  expect(bad.out).toContain('ignores case');
  answer = folder({ git: false, refused: 'It contains the office.' });
  const none = await cli(['list']);
  expect(none.out).toContain('No project can have this folder. It contains');
  expect(none.out).not.toContain('git');
});

it('makes one, with git unless told not to', async () => {
  answer = folder({ path: '/home/me/shop' });
  // From the folder the command runs in
  expect((await cli(['create', 'shop'])).out).toBe('Made /home/me/shop\n');
  await cli(['create', '/home/me/bare', '--no-git']);
  expect(api.asked).toEqual([
    'POST /folders {"path":"/home/me/shop","git":true}',
    'POST /folders {"path":"/home/me/bare","git":false}',
  ]);
});

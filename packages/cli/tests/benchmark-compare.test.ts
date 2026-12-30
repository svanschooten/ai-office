import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { EXIT } from '../src/errors';
import { runCli } from '../../../tests/helpers/cli';
import { type StubApi, stubApi } from '../../../tests/helpers/stub-api';

let home: string;
let api: StubApi;
let made: string;

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-compare-'));
  made = 'long.txt';
  api = await stubApi(route => {
    const file = { path: made, kind: 'text', bytes: 300_000 };
    return route.startsWith('POST')
      ? {
          status: 200,
          body: { pair: { id: 'p1', test: 'bug-fix', a: [file], b: [] } },
        }
      : { status: 200, body: { ...file, content: 'the start', cut: true } };
  });
});
afterEach(async () => {
  await api.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const compare = (...args: string[]) =>
  runCli(['benchmark', 'compare', ...args], { home, env: api.env });

it('says when it has only the start of a file, also when it saves it', async () => {
  const shown = await compare();
  expect(shown.out).toContain('only the start of this file is shown');
  expect(shown.out).not.toContain('--save');

  const to = path.join(home, 'compared');
  const saved = await compare('--save', to);
  const file = path.join(to, 'A', made);
  expect(fs.readFileSync(file, 'utf8')).toBe('the start');
  expect(saved.out).toContain(`only the start of these was saved:\n  ${file}`);
});

it('saves nothing outside the folder', async () => {
  made = '../../outside.txt';
  const { code } = await compare('--save', path.join(home, 'compared'));
  expect(code).not.toBe(EXIT.ok);
  expect(fs.existsSync(path.join(home, 'outside.txt'))).toBe(false);
});

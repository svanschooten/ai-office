import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { keepWork } from '../../src/benchmark/keep-work';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keep-work-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('keeps what the team wrote, and follows no link', () => {
  const root = path.join(dir, 'project');
  const put = (file: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  };
  put('outside/key.md', 'secret');
  put('project/fee.js', 'fixed');
  put('project/README.md', 'given');
  put('project/docs/changes.md', 'what');
  put('project/project.md', "the office's");
  put('project/.ai-office/x.md', "the office's");
  put('project/program.bin', 'no text');
  put('project/large.txt', 'x'.repeat(1_000_001));
  fs.symlinkSync(path.join(dir, 'outside'), path.join(root, 'folder'));
  fs.symlinkSync(path.join(dir, 'outside/key.md'), path.join(root, 'key.md'));
  put('run/bug-fix-1/work/old.md', 'of a round that was stopped');

  const to = path.join(dir, 'run/bug-fix-1');
  const seed = { 'README.md': 'given', 'fee.js': 'wrong' };
  expect(keepWork(root, seed, to)).toEqual(['docs/changes.md', 'fee.js']);
  expect(
    fs.readdirSync(path.join(to, 'work'), { recursive: true }).sort()
  ).toEqual(['docs', 'docs/changes.md', 'fee.js']);
  expect(keepWork(path.join(dir, 'none'), {}, to)).toEqual([]);
});

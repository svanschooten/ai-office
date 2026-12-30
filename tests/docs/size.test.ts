import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { sizeWarnings } from '../../scripts/check-docs-size';

const numbers = { default: 10, documents: { 'docs/long.md': 20 } };
let root: string;

const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=test', '-c', 'user.email=test@localhost', ...args],
    { cwd: root, stdio: 'pipe' }
  );
function write(file: string, words: number): void {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), 'word '.repeat(words));
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-size-'));
  git('init', '-q', '-b', 'master');
  write('docs/long.md', 15);
  write('docs/other.md', 12);
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  git('switch', '-q', '-c', 'change');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('says how long a document is, its number and what the change added', () => {
  write('docs/long.md', 23);
  git('commit', '-q', '-a', '-m', 'change');
  const [warning, ...others] = sizeWarnings(root, 'master', numbers);
  expect(warning).toContain(
    '::warning file=docs/long.md::docs/long.md has 23 words, and its number is 20. This change added 8.'
  );
  expect(others).toEqual([]);
});

it('compares a new document with the default', () => {
  write('docs/new.md', 11);
  write('docs/short.md', 10);
  const warnings = sizeWarnings(root, 'master', numbers);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain('docs/new.md has 11 words');
  expect(warnings[0]).toContain('This change added 11.');
});

it('is silent about a document that was too long already and did not grow', () => {
  write('docs/other.md', 11);
  expect(sizeWarnings(root, 'master', numbers)).toEqual([]);
});

it('leaves out what is generated, archived, a changelog or the skill', () => {
  for (const file of [
    'docs/cli.md',
    'docs/api.md',
    'docs/benchmarks.md',
    'docs/archive/old.md',
    'CHANGELOG.md',
    'skills/ai-office/SKILL.md',
  ]) {
    write(file, 50);
  }
  expect(sizeWarnings(root, 'master', numbers)).toEqual([]);
});

it('only warns when a document with a number is moved or removed', () => {
  git('mv', 'docs/long.md', 'docs/moved.md');
  git('commit', '-q', '-m', 'change');
  expect(sizeWarnings(root, 'master', numbers)).toEqual([
    expect.stringContaining('::warning file=docs/moved.md::'),
    expect.stringMatching(
      /^::warning file=scripts\/docs-size\.json::docs\/long\.md has a number/
    ),
  ]);
});

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const SCRIPT = path.resolve('.github/scripts/changed-areas.sh');
let root: string;

const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=test', '-c', 'user.email=test@localhost', ...args],
    { cwd: root, stdio: 'pipe' }
  );
function write(file: string, text = `${file}\n`.repeat(20)): void {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
}
function commit(): void {
  git('add', '-A');
  git('commit', '-q', '-m', 'x');
}

const CODE = 'packages/core/src/errors.ts';
const TEMPLATE = 'packages/core/templates/messages/escalation.md';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'areas-'));
  git('init', '-q', '-b', 'master');
  [CODE, TEMPLATE, 'docs/tutorial.md'].forEach(file => write(file));
  commit();
  git('switch', '-q', '-c', 'change');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** What CI runs for the change. */
function areas(): string[] {
  commit();
  return execFileSync(SCRIPT, ['pull_request', 'master'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(line => line.endsWith('=true'))
    .map(line => line.replace('=true', ''));
}

it.each([
  ['docs/tutorial.md', ['docs']],
  ['docs/café.md', ['docs']],
  ['README.md', ['docs']],
  ['packages/core/README.md', ['docs']],
  [TEMPLATE, ['node']],
  [CODE, ['node']],
  ['clients/web/README.md', ['docs']],
  ['clients/web/src/main.ts', ['web']],
  ['benchmarks/README.md', ['docs', 'results']],
])('a change to %s runs %s', (file, expected) => {
  write(file, 'new\n');
  expect(areas()).toEqual(expected);
});

it.each([CODE, TEMPLATE])(
  'runs the full tests when %s becomes a document',
  file => {
    git('mv', file, 'docs/moved.md');
    expect(areas()).toEqual(['node', 'docs']);
  }
);

it('checks the documents when one is removed', () => {
  git('rm', '-q', 'docs/tutorial.md');
  expect(areas()).toEqual(['docs']);
});

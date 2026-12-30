import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { isInGitFolder } from '../src/git-folders';
import { gitSettings } from '../src/git-settings';

let root: string;
beforeEach(() => {
  root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-git-folders-'))
  );
  // The settings of whoever runs the tests don't count
  vi.stubEnv('HOME', path.join(root, 'home'));
  vi.stubEnv('XDG_CONFIG_HOME', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });

it('reads settings as git does', () => {
  const file = path.join(root, 'settings');
  fs.writeFileSync(
    file,
    String.raw`# hooksPath = none \
[core] hooksPath = "a # b" ; more
  HOOKSPATH=c\\d  e   # more
  worktree = one\
two\\three\"
[include]
path = "  quoted  "
[Include]path=~/x
[includeIf "gitdir:[a] \"b\""]
path = y
`
  );
  const said = git(root, 'config', '--file', file, '--no-includes', '-z', '-l')
    .split('\0')
    .slice(0, -1)
    .map(one => {
      const end = one.indexOf('\n');
      const parts = one.slice(0, end).split('.');
      return {
        name: `${parts[0]}.${parts.at(-1)}`,
        value: one.slice(end + 1),
      };
    });

  expect(said).toHaveLength(6);
  expect(gitSettings(fs.readFileSync(file, 'utf8'))).toEqual(said);
});

describe('isInGitFolder', () => {
  const inGit = (project: string, rel: string) =>
    isInGitFolder(project, path.join(project, rel));

  it('knows what git goes by outside its folder', () => {
    const project = path.join(root, 'app');
    fs.mkdirSync(project);
    git(root, 'init', '-q');
    git(root, 'config', 'core.hooksPath', 'app/hooks');
    git(project, 'init', '-q');
    git(project, 'config', 'include.path', '../.gitconfig');
    fs.symlinkSync('../../x.sh', path.join(project, '.git/hooks/post-merge'));
    const files = [
      'hooks/pre-commit',
      '.gitconfig',
      'x.sh',
      '.husky/x',
      'y.sh',
    ];
    expect(files.filter(file => inGit(project, file))).toEqual(
      files.slice(0, -1)
    );
  });

  it('knows a project that is a part of a git folder, or a worktree in one', () => {
    git(root, 'init', '-q', '--bare');
    fs.mkdirSync(path.join(root, 'main'));
    expect(inGit(path.join(root, 'hooks'), 'pre-commit')).toBe(true);
    expect(inGit(path.join(root, 'main'), 'index.ts')).toBe(false);
  });
});

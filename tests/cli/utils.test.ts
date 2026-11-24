import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getProjectIdFromCwd } from '../../src/cli/utils';

describe('getProjectIdFromCwd', () => {
  let root: string;
  let cwd: string;
  beforeEach(() => {
    cwd = process.cwd();
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cli-')));
    fs.mkdirSync(path.join(root, '.ai-office'));
    process.chdir(root);
  });
  afterEach(() => {
    process.chdir(cwd);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('prefers project.json over an edited project.md', async () => {
    fs.writeFileSync(
      path.join(root, '.ai-office', 'project.md'),
      'ID: wrong\n'
    );
    fs.writeFileSync(
      path.join(root, '.ai-office', 'project.json'),
      JSON.stringify({ id: 'p1', name: 'X', created: 'now' })
    );
    expect(await getProjectIdFromCwd()).toBe('p1');
  });

  it('falls back to the ID line of project.md', async () => {
    fs.writeFileSync(
      path.join(root, '.ai-office', 'project.md'),
      '# P\nID: p2\n'
    );
    expect(await getProjectIdFromCwd()).toBe('p2');
  });

  it('walks up from a subfolder', async () => {
    fs.writeFileSync(
      path.join(root, '.ai-office', 'project.json'),
      JSON.stringify({ id: 'p3', name: 'X', created: 'now' })
    );
    const sub = path.join(root, 'a', 'b');
    fs.mkdirSync(sub, { recursive: true });
    expect(await getProjectIdFromCwd(sub)).toBe('p3');
  });

  it('skips an .ai-office folder without a project in it', async () => {
    fs.writeFileSync(
      path.join(root, '.ai-office', 'project.json'),
      JSON.stringify({ id: 'p4', name: 'X', created: 'now' })
    );
    // Like the office home ~/.ai-office: config, but no project.
    const sub = path.join(root, 'nested');
    fs.mkdirSync(path.join(sub, '.ai-office'), { recursive: true });
    expect(await getProjectIdFromCwd(sub)).toBe('p4');
  });
});

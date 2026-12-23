import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { findProtectedPaths } from '../../../src/runtime/execution/protected-paths';
import { tempDir } from './helpers';

describe('findProtectedPaths', () => {
  const workspace = tempDir('protected');
  const touch = (rel: string) => {
    const file = path.join(workspace, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'x');
  };
  touch('.git/hooks/pre-commit');
  touch('.env');
  touch('.env.local');
  touch('packages/api/.env');
  touch('.ai-office/worker-1.db');
  touch('.ai-office/worker-1.db-wal');
  touch('.ai-office/project.md');
  touch('.ai-office/project.json');
  touch('.ai-office/wiki/page.md');
  touch('node_modules/pkg/.env');
  touch('secrets/key.pem');
  touch('src/index.ts');
  fs.symlinkSync(
    path.join(workspace, 'src'),
    path.join(workspace, '.env.link')
  );

  afterAll(() => fs.rmSync(workspace, { recursive: true, force: true }));

  const byPath = (patterns?: string[]) =>
    Object.fromEntries(
      findProtectedPaths(workspace, patterns).map(p => [
        p.rel,
        `${p.mode}${p.isDirectory ? '/' : ''}`,
      ])
    );

  it('keeps git, the project doc and notes read-only and hides secrets and databases', () => {
    expect(byPath()).toEqual({
      '.git': 'readonly/',
      '.env': 'hidden',
      '.env.local': 'hidden',
      'packages/api/.env': 'hidden',
      '.ai-office/worker-1.db': 'hidden',
      '.ai-office/worker-1.db-wal': 'hidden',
      '.ai-office/project.md': 'readonly',
      '.ai-office/project.json': 'readonly',
      // Made so it can be mounted: code can't plant templates there
      '.ai-office/positions': 'readonly/',
      // And playbooks, the know-how a worker is told to follow
      '.ai-office/playbooks': 'readonly/',
      // So that it can't be moved aside with all this in it
      '.ai-office': 'pinned/',
      // Notes only grow through write_note
      '.ai-office/notes': 'readonly/',
      // Made as well: code can't make up the checks it is judged by
      '.ai-office/checks.yaml': 'readonly',
    });
  });

  it('makes the positions folder only in a project root', () => {
    const plain = tempDir('protected-plain');
    try {
      findProtectedPaths(plain);
      expect(fs.existsSync(path.join(plain, '.ai-office'))).toBe(false);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  });

  it('mounts an empty manifest where there is none, and keeps one', () => {
    const project = tempDir('protected-manifest');
    const manifest = path.join(project, '.ai-office/project.json');
    try {
      fs.mkdirSync(path.dirname(manifest));
      expect(findProtectedPaths(project)).toContainEqual({
        rel: '.ai-office/project.json',
        isDirectory: false,
        mode: 'readonly',
      });
      expect(fs.readFileSync(manifest, 'utf8')).toBe('');

      fs.writeFileSync(manifest, '{"id":"p1"}');
      findProtectedPaths(project);
      expect(fs.readFileSync(manifest, 'utf8')).toBe('{"id":"p1"}');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it("hides the position's own forbidden paths", () => {
    expect(byPath(['secrets/'])).toMatchObject({ secrets: 'hidden/' });
  });

  it('refuses names that would break the mount syntax', () => {
    const odd = tempDir('protected-odd');
    try {
      fs.writeFileSync(path.join(odd, '.env.a,b'), 'x');
      expect(() => findProtectedPaths(odd)).toThrow(/unsupported characters/);
    } finally {
      fs.rmSync(odd, { recursive: true, force: true });
    }
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import realFs from 'fs';
import { syncBuiltinESMExports } from 'module';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';
import { HttpServer } from '../../src/api/http-server';
import { MAX_FOLDERS } from '../../src/runtime/folders';

describe('/api/v1/folders', () => {
  let base: string;
  let root: string;
  let office: string;
  let close: () => Promise<unknown>;
  let secret: string;
  let limited: string;
  let url: string;
  const projects: object[] = [];

  const get = async (at?: string, token = secret) => {
    const query = at === undefined ? '' : `?path=${encodeURIComponent(at)}`;
    const answer = await fetch(`${url}${query}`, { headers: bearer(token) });
    return { status: answer.status, body: (await answer.json()) as any };
  };
  const make = async (body: object) => {
    const answer = await fetch(url, {
      method: 'POST',
      headers: { ...bearer(secret), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: answer.status, body: (await answer.json()) as any };
  };
  const folder = (...parts: string[]) => {
    const at = path.join(root, ...parts);
    fs.mkdirSync(at, { recursive: true });
    return at;
  };
  const names = async (at?: string) =>
    (await get(at)).body.folders.map((f: { name: string }) => f.name);

  beforeEach(async () => {
    base = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'folders-api-'))
    );
    root = path.join(base, 'home');
    office = folder('office-data');
    projects.length = 0;
    const { auth } = await testAuth();
    const server = new HttpServer(
      testApiDeps({
        auth,
        ceo: { projects: { listProjects: () => projects } } as never,
      }),
      {
        workspaceRoots: [root, path.join(base, 'second'), '/not/there'],
        deniedRoots: () => [office],
      }
    )
      .getApp()
      .listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    close = () => new Promise(resolve => server.close(resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/folders`;
    const token = async (extra: object) =>
      (
        await auth.tokens.create({
          name: 'test',
          scopes: ['read', 'approve'],
          ...extra,
        })
      ).secret;
    secret = await token({});
    limited = await token({ projects: ['p1'] });
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('tells whose .ai-office a folder holds, by its project.json', async () => {
    const at = folder('moved');
    expect((await get(at)).body).not.toHaveProperty('holds');
    folder('moved', '.ai-office');
    const file = path.join(at, '.ai-office', 'project.json');
    fs.writeFileSync(file, JSON.stringify({ id: 'p1', name: 'Site' }));
    expect((await get(at)).body.holds).toBe('p1');
    fs.writeFileSync(file, 'broken');
    expect((await get(at)).body).not.toHaveProperty('holds');
  });

  it('starts in the first root, and shows folders only', async () => {
    folder('b');
    folder('a');
    folder('.hidden');
    fs.writeFileSync(path.join(root, 'file'), '');
    const { body } = await get();
    expect(body).toMatchObject({
      path: root,
      parent: null,
      roots: [root],
      truncated: false,
      git: false,
    });
    expect(body.folders).toEqual([
      { name: 'a', path: path.join(root, 'a') },
      { name: 'b', path: path.join(root, 'b') },
    ]);
    // It holds the office's folder, which it doesn't show
    expect(body.refused).toContain("the office's own folder");

    fs.mkdirSync(path.join(base, 'second'));
    expect((await get(path.join(root, 'a'))).body).toMatchObject({
      parent: root,
      roots: [root, path.join(base, 'second')],
      folders: [],
    });
  });

  it('shows nothing outside the roots or of the office, however it is named', async () => {
    fs.mkdirSync(path.join(base, 'outside', 'secret'), { recursive: true });
    fs.mkdirSync(path.join(office, 'config'));
    folder('mine');
    const link = (name: string, to: string) =>
      fs.symlinkSync(to, path.join(root, name));
    link('out', path.join(base, 'outside'));
    link('data', office);
    link('dangling', path.join(root, 'none'));
    link('again', path.join(root, 'mine'));
    expect(await names()).toEqual(['again', 'mine']);
    for (const wrong of [
      base,
      path.join(base, 'outside'),
      // Whether it exists is not told either
      path.join(base, 'nothing'),
      `${root}/../outside`,
      path.join(root, 'out'),
      office,
      path.join(office, 'config'),
      path.join(root, 'data', 'config'),
      'mine',
    ]) {
      const answer = await get(wrong);
      expect(answer.status, wrong).toBe(400);
      expect(JSON.stringify(answer.body)).not.toContain('secret');
      expect((await make({ path: `${wrong}/new` })).status, wrong).toBe(400);
    }
    expect(fs.existsSync(path.join(base, 'outside', 'new'))).toBe(false);
    expect((await get(path.join(root, 'none'))).status).toBe(404);
    fs.writeFileSync(path.join(root, 'file'), '');
    expect((await get(path.join(root, 'file'))).status).toBe(400);
  });

  it('says which project has a folder, and what can not be one', async () => {
    const shop = folder('code', 'shop');
    folder('code', 'shop', 'src');
    const old = folder('code', 'old');
    projects.push(
      { id: 'p1', name: 'Shop', rootDirectory: shop, status: 'executing' },
      { id: 'p2', name: 'Old', rootDirectory: old, status: 'archived' }
    );
    const project = { id: 'p1', name: 'Shop' };
    const code = (await get(path.join(root, 'code'))).body;
    expect(code.folders).toEqual([
      { name: 'old', path: old },
      { name: 'shop', path: shop, project },
    ]);
    expect(code.refused).toContain('project Shop');
    expect((await get(shop)).body).toMatchObject({ project });
    expect((await get(shop)).body.refused).toBeUndefined();
    expect((await get(path.join(shop, 'src'))).body.refused).toContain('Shop');
  });

  it('makes a folder, as a git repository when asked', async () => {
    // Would have git make its repository elsewhere
    vi.stubEnv('GIT_DIR', path.join(base, 'elsewhere'));
    const shop = path.join(root, 'shop');
    expect(await make({ path: shop, git: true })).toMatchObject({
      status: 201,
      body: { path: shop, parent: root, git: true, folders: [] },
    });
    expect(fs.existsSync(path.join(shop, '.git', 'HEAD'))).toBe(true);
    expect((await make({ path: shop })).status).toBe(409);

    const plain = path.join(root, 'plain');
    expect((await make({ path: plain })).body.git).toBe(false);
    expect((await make({ path: path.join(root, 'no', 'where') })).status).toBe(
      404
    );
    expect((await make({ path: path.join(root, '.dot') })).status).toBe(400);

    // Made all the same where git does not work
    vi.stubEnv('PATH', path.join(base, 'none'));
    const bare = await make({ path: path.join(root, 'bare'), git: true });
    expect(bare).toMatchObject({ status: 201, body: { git: false } });
  });

  it('lists only so many', async () => {
    for (let i = 0; i <= MAX_FOLDERS; i++) folder('many', `f${i}`);
    const { body } = await get(path.join(root, 'many'));
    expect(body.folders).toHaveLength(MAX_FOLDERS);
    expect(body.truncated).toBe(true);
  });

  it('takes few looks at each folder, which are slow on a Windows drive', async () => {
    const many = folder('deep', 'er', 'many');
    const looks = [
      vi.spyOn(realFs, 'statSync'),
      vi.spyOn(realFs, 'realpathSync'),
      vi.spyOn(realFs, 'existsSync'),
    ];
    syncBuiltinESMExports();
    try {
      const count = async (made: number) => {
        for (let i = 0; i < made; i++) folder('deep', 'er', 'many', `f${i}`);
        looks.forEach(look => look.mockClear());
        expect(await names(many)).toHaveLength(made);
        return looks.reduce((sum, look) => sum + look.mock.calls.length, 0);
      };
      // Those for the folder itself depend on how deep it lies
      const itself = await count(1);
      const each = ((await count(50)) - itself) / 49;
      expect(each).toBeGreaterThanOrEqual(1);
      expect(each).toBeLessThan(2);
    } finally {
      for (const look of looks) look.mockRestore();
      syncBuiltinESMExports();
    }
  });

  it('is not for a token limited to some projects', async () => {
    expect((await get(undefined, limited)).status).toBe(403);
  });
});

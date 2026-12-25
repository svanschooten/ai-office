import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';
import { HttpServer } from '../../src/api/http-server';
import { notesPath } from '../../src/runtime/worker-notes';

const ADA = '6F9619FF-8b86-4011-b42d-00c04fc964ff';

describe('/api/v1/projects/:id/notes', () => {
  let home: string;
  let root: string;
  let close: () => Promise<unknown>;
  let get: (
    at: string,
    projects?: string[]
  ) => Promise<{ status: number; body: any }>;
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-api-'));
    root = path.join(home, 'shop');
    fs.mkdirSync(root);
    const { auth } = await testAuth();
    const app = new HttpServer(
      testApiDeps({
        auth,
        ceo: {
          projects: {
            getProject: (id: string) =>
              id === 'p1' ? { id, rootDirectory: root } : undefined,
          },
        } as never,
        workers: {
          list: async () => [
            {
              status: 'terminated',
              config: { id: ADA, name: 'Ada', position: 'coder', model: 'm' },
            },
          ],
        } as never,
      })
    ).getApp();
    const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    close = () => new Promise(resolve => server.close(resolve));
    const { port } = server.address() as AddressInfo;
    get = async (at, projects) => {
      const { secret } = await auth.tokens.create({
        name: 'test',
        scopes: ['read'],
        ...(projects === undefined ? {} : { projects }),
      });
      const res = await fetch(
        `http://127.0.0.1:${port}/api/v1/projects/${at}`,
        { headers: bearer(secret) }
      );
      return { status: res.status, body: await res.json() };
    };
  });
  afterEach(async () => {
    await close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('lists the notes with who wrote them, also who left, and gives their text', async () => {
    expect((await get('p1/notes')).body).toEqual({ items: [] });
    write(notesPath(ADA), '\n## 2026-12-25\n\nThe port is 8080.\n');
    write('.ai-office/notes/zed.md', 'Of someone unknown');
    const { items } = (await get('p1/notes')).body;
    const worker = { id: ADA, name: 'Ada', position: 'coder' };
    expect(items).toEqual([
      {
        id: ADA.toLowerCase(),
        worker,
        updatedAt: expect.any(String),
        bytes: 34,
      },
      { id: 'zed', updatedAt: expect.any(String), bytes: 18 },
    ]);
    expect((await get(`p1/notes/${items[0].id}`)).body).toMatchObject({
      worker,
      markdown: '\n## 2026-12-25\n\nThe port is 8080.\n',
      truncated: false,
    });
  });

  it('gives the last whole notes of a file that is too long', async () => {
    const note = (n: number) =>
      `\n## ${new Date(n).toISOString()}\n\n${'## Its own heading\n'.repeat(60)}\n`;
    write(
      '.ai-office/notes/zed.md',
      Array.from({ length: 300 }, (_, n) => note(n)).join('')
    );
    const { body } = await get('p1/notes/zed');
    expect(body.truncated).toBe(true);
    expect(body.markdown).toMatch(/^\n## 1970-01-01T00:00:00\.\d+Z\n/);
    expect(body.markdown.endsWith(note(299))).toBe(true);
    expect(body.markdown.length).toBeLessThanOrEqual(200_000);
  });

  it('never reads anything else', async () => {
    fs.writeFileSync(path.join(home, 'secret.md'), 'secret');
    write('.ai-office/project.md', 'The plan');
    write('.ai-office/notes/image.png', 'x');
    fs.mkdirSync(path.join(root, '.ai-office/notes/folder.md'));
    fs.symlinkSync(
      path.join(home, 'secret.md'),
      path.join(root, '.ai-office/notes/link.md')
    );
    fs.linkSync(
      path.join(home, 'secret.md'),
      path.join(root, '.ai-office/notes/hard.md')
    );
    expect((await get('p1/notes')).body).toEqual({ items: [] });
    for (const id of ['link', 'hard', 'folder', '..%2Fproject', 'gone']) {
      expect((await get(`p1/notes/${id}`)).status).toBe(404);
    }

    fs.rmSync(path.join(root, '.ai-office/notes'), { recursive: true });
    fs.symlinkSync(home, path.join(root, '.ai-office/notes'));
    expect((await get('p1/notes')).body).toEqual({ items: [] });
    expect((await get('p1/notes/secret')).status).toBe(404);
  });

  it('is of one project, and empty when its folder is gone', async () => {
    write(notesPath(ADA), 'Mine');
    expect((await get('p2/notes')).status).toBe(404);
    expect((await get('p1/notes', ['p2'])).status).toBe(403);
    expect((await get(`p1/notes/${ADA.toLowerCase()}`, ['p2'])).status).toBe(
      403
    );
    expect((await get('p1/notes', ['p1'])).body.items).toHaveLength(1);
    fs.rmSync(root, { recursive: true });
    expect((await get('p1/notes')).body).toEqual({ items: [] });
  });
});

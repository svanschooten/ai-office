import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import type { Scope } from '@ai-office/core/auth';
import { LessonBook } from '@ai-office/core/config/lessons';
import { PlaybookRegistry } from '@ai-office/core/config/playbooks';
import { HttpServer } from '../../src/api/http-server';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

describe('/api/v1/lessons', () => {
  const cleanup: Array<() => Promise<unknown> | void> = [];
  let emit: ReturnType<typeof vi.fn>;
  const listProposals = vi.fn();
  let as: (
    scopes: Scope[],
    projects?: string[]
  ) => Promise<
    (
      method: string,
      at?: string,
      body?: unknown
    ) => Promise<{ status: number; body: any }>
  >;

  beforeEach(async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lessons-api-'));
    cleanup.push(() => fs.rmSync(root, { recursive: true, force: true }));
    const projects = new Map(
      ['p1', 'p2'].map(id => {
        const rootDirectory = path.join(root, id);
        fs.mkdirSync(rootDirectory);
        return [id, { id, rootDirectory }];
      })
    );
    emit = vi.fn().mockResolvedValue(undefined);
    const { auth } = await testAuth();
    const app = new HttpServer(
      testApiDeps({
        auth,
        daemon: { stop: vi.fn() },
        office: {} as never,
        ceo: { getProject: (id: string) => projects.get(id) } as never,
        templates: {
          get: (id: string) => (id === 'coder' ? {} : undefined),
        } as never,
        lessons: new LessonBook(
          new PlaybookRegistry({
            builtin: path.join(root, 'none'),
            user: path.join(root, 'user'),
          }),
          () => 2
        ),
        lessonProposals: { list: listProposals } as never,
        events: { emit } as never,
      })
    ).getApp();
    const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    cleanup.push(() => new Promise(resolve => server.close(resolve)));
    const { port } = server.address() as AddressInfo;
    as = async (scopes, limited) => {
      const { secret } = await auth.tokens.create({
        name: 'test',
        scopes,
        ...(limited === undefined ? {} : { projects: limited }),
      });
      const headers = {
        ...bearer(secret),
        'content-type': 'application/json',
      };
      return async (method, at = '', body) => {
        const res = await fetch(
          `http://127.0.0.1:${port}/api/v1/lessons${at}`,
          {
            method,
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }
        );
        return { status: res.status, body: await res.json() };
      };
    };
  });
  afterEach(async () => {
    for (const done of cleanup.splice(0).reverse()) await done();
  });

  const changes = () =>
    emit.mock.calls
      .map(([event]) => event)
      .filter(event => event.type === 'lesson.changed');

  it('adds, edits, merges and removes, and records each with the old text', async () => {
    const call = await as(['read', 'approve']);
    const one = await call('POST', '', { position: 'coder', text: 'One.' });
    expect(one.status).toBe(201);
    expect(one.body.source).toMatch(/^\d{4}-\d\d-\d\d$/);
    const two = await call('POST', '', { position: 'coder', text: 'Two.' });
    const full = await call('POST', '', { position: 'coder', text: 'Three.' });
    expect(full.status).toBe(409);
    const edited = await call('PATCH', `/${one.body.id}`, { text: 'First.' });
    expect((await call('DELETE', `/${one.body.id}`)).status).toBe(404);
    const merged = await call('POST', '', {
      position: 'coder',
      text: 'Both.',
      replaces: [edited.body.id, two.body.id],
    });
    const list = await call('GET');
    expect(list.body).toMatchObject({
      items: [{ id: merged.body.id, text: 'Both.', used: true }],
      maxPerPosition: 2,
    });
    expect((await call('DELETE', `/${merged.body.id}`)).status).toBe(200);
    expect(
      changes().map(e => [e.data.action, e.data.text, e.data.was])
    ).toEqual([
      ['added', 'One.', []],
      ['added', 'Two.', []],
      ['edited', 'First.', ['One.']],
      ['replaced', 'Both.', ['First.', 'Two.']],
      ['removed', 'Both.', []],
    ]);
  });

  it('shows a limited token the proposals of its projects', async () => {
    const proposal = (id: string, projectId: string) => ({
      id,
      projectId,
      position: 'coder',
      text: 'Sort a copy.',
      taskId: 'T1',
      review: 'It changes the list.',
      status: 'proposed',
      createdAt: '2026-12-22T12:00:00.000Z',
      updatedAt: '2026-12-22T12:00:00.000Z',
    });
    listProposals.mockResolvedValue([proposal('a', 'p1'), proposal('b', 'p2')]);
    const all = await (await as(['read']))('GET', '/proposals');
    expect(all.body.items).toHaveLength(2);
    const limited = await as(['read'], ['p1']);
    const { body } = await limited('GET', '/proposals');
    expect(body.items.map((p: { id: string }) => p.id)).toEqual(['a']);
    expect(listProposals).toHaveBeenLastCalledWith({
      projectId: undefined,
      status: 'proposed',
    });
  });

  it('refuses a position there is not, and changes without the scope', async () => {
    const call = await as(['read', 'approve']);
    const lesson = { position: 'coder', text: 'One.' };
    expect((await call('POST', '', { ...lesson, position: 'x' })).status).toBe(
      400
    );
    const reader = await as(['read', 'interact']);
    expect((await reader('POST', '', lesson)).status).toBe(403);
    expect((await reader('GET')).status).toBe(200);
  });

  it("keeps a limited token to its project's own lessons", async () => {
    const owner = await as(['read', 'approve']);
    const office = await owner('POST', '', { position: 'coder', text: 'All.' });
    const call = await as(['read', 'approve'], ['p1']);
    const lesson = { position: 'coder', text: 'Own.' };
    expect((await call('GET')).status).toBe(403);
    expect((await call('GET', '?project=p2')).status).toBe(403);
    expect((await call('POST', '', lesson)).status).toBe(403);
    expect((await call('POST', '?project=p2', lesson)).status).toBe(403);
    const own = await call('POST', '?project=p1', lesson);
    expect(own.body.level).toBe('project');
    expect(changes().at(-1).projectId).toBe('p1');
    const at = `/${office.body.id}?project=p1`;
    expect((await call('PATCH', at, { text: 'Mine.' })).status).toBe(403);
    expect((await call('DELETE', at)).status).toBe(403);
    const { body } = await call('GET', '?project=p1');
    expect(body.items.map((l: { text: string }) => l.text)).toEqual([
      'Own.',
      'All.',
    ]);
    expect((await call('DELETE', `/${own.body.id}?project=p1`)).status).toBe(
      200
    );
  });
});

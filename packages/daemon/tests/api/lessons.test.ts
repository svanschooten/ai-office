import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import type { Scope } from '@svanschooten/ai-office-core/auth';
import { LessonBook } from '@svanschooten/ai-office-core/config/lessons';
import { PlaybookRegistry } from '@svanschooten/ai-office-core/config/playbooks';
import { notifyUser } from '../../src/runtime/user-notices';
import { OfficeDatabase } from '../../src/store/office-database';
import type { NewLessonProposal } from '../../src/store/repositories/lesson-proposals';
import { HttpServer } from '../../src/api/http-server';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

describe('/api/v1/lessons', () => {
  const cleanup: Array<() => Promise<unknown> | void> = [];
  let emit: ReturnType<typeof vi.fn>;
  let database: OfficeDatabase;
  let root: string;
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
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lessons-api-'));
    cleanup.push(() => fs.rmSync(root, { recursive: true, force: true }));
    const projects = new Map(
      ['p1', 'p2'].map(id => {
        const rootDirectory = path.join(root, id);
        fs.mkdirSync(rootDirectory);
        return [id, { id, name: `Shop ${id}`, rootDirectory }];
      })
    );
    database = new OfficeDatabase(':memory:');
    await database.initializeSchema();
    cleanup.push(() => database.close());
    const at = '2026-12-22T12:00:00.000Z';
    for (const project of projects.values()) {
      await database.projects.save({
        ...project,
        description: 'A shop',
        status: 'completed',
        createdAt: at,
        updatedAt: at,
      });
    }
    emit = vi.fn().mockResolvedValue(undefined);
    const { auth } = await testAuth();
    const app = new HttpServer(
      testApiDeps({
        auth,
        daemon: { stop: vi.fn() },
        office: {} as never,
        ceo: {
          projects: { getProject: (id: string) => projects.get(id) },
        } as never,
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
        lessonProposals: database.lessonProposals,
        messages: database.messages,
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

  /** Save a proposal, and give its id. */
  const propose = async (
    text: string,
    more: Partial<NewLessonProposal> = {}
  ) => {
    const projectId = more.projectId ?? 'p1';
    const [saved] = await database.lessonProposals.save(projectId, 0, [
      {
        projectId,
        position: 'coder',
        text,
        taskId: 'T1',
        review: 'It changes the list.',
        ...more,
      },
    ]);
    return saved!.id;
  };
  // Making a token is in the log too
  const lessonEvents = () =>
    emit.mock.calls
      .map(([event]) => event)
      .filter(event => event.type.startsWith('lesson.'));
  const statusOf = async (id: string) =>
    (await database.lessonProposals.get(id))?.status;
  const written = () =>
    fs.existsSync(path.join(root, 'user', 'lessons.md'))
      ? fs.readFileSync(path.join(root, 'user', 'lessons.md'), 'utf8')
      : '';

  it('writes a proposal only once it is approved, with where it is from', async () => {
    const call = await as(['read', 'approve']);
    const id = await propose('Sort a copy.');
    expect(written()).toBe('');
    expect((await call('GET')).body.items).toEqual([]);

    const approved = await call('POST', `/proposals/${id}/approve`, {
      level: 'user',
    });
    expect(approved.status).toBe(201);
    expect(approved.body).toMatchObject({
      text: 'Sort a copy.',
      level: 'user',
    });
    expect(approved.body.source).toMatch(/^\d{4}-\d\d-\d\d, T1 of Shop p1$/);
    expect(written()).toContain('Sort a copy.');
    expect((await call('GET', '/proposals')).body.items).toEqual([]);
    expect(lessonEvents().map(e => e.type)).toEqual([
      'lesson.approved',
      'lesson.changed',
    ]);

    // Only the first answer counts
    for (const answer of ['approve', 'reject']) {
      const again = await call(
        'POST',
        `/proposals/${id}/${answer}`,
        answer === 'approve' ? {} : undefined
      );
      expect(again.status).toBe(409);
    }
    expect(await statusOf(id)).toBe('approved');
  });

  it('writes your own text, and for its own project unless told otherwise', async () => {
    const call = await as(['read', 'approve']);
    const id = await propose('Drafted.');
    const { body } = await call('POST', `/proposals/${id}/approve`, {
      text: 'Mine.',
    });
    expect(body).toMatchObject({ text: 'Mine.', level: 'project' });
    expect(written()).toBe('');
    expect(lessonEvents()[0].data.drafted).toBe('Drafted.');
  });

  it('writes nothing for one that is rejected, and records it', async () => {
    const call = await as(['read', 'approve']);
    const id = await propose('No.');
    const { body } = await call('POST', `/proposals/${id}/reject`);
    expect(body).toMatchObject({ id, status: 'rejected' });
    expect(written()).toBe('');
    expect(lessonEvents().map(e => [e.type, e.projectId])).toEqual([
      ['lesson.rejected', 'p1'],
    ]);
  });

  it('puts a change in the place of the lesson it is of', async () => {
    const call = await as(['read', 'approve']);
    const old = await call('POST', '', { position: 'coder', text: 'Old.' });
    const replaces = { id: old.body.id, text: 'Old.' };
    const id = await propose('New.', { replaces });
    const late = await propose('Later.', { replaces });
    await call('POST', `/proposals/${id}/approve`, {});
    const texts = async () =>
      (await call('GET')).body.items.map((l: { text: string }) => l.text);
    expect(await texts()).toEqual(['New.']);
    expect(changes().at(-1).data).toMatchObject({
      action: 'replaced',
      was: ['Old.'],
    });

    // What the other one changes is gone, so the user has to choose
    const refused = await call('POST', `/proposals/${late}/approve`, {});
    expect(refused.status).toBe(409);
    expect(await statusOf(late)).toBe('proposed');
    await call('POST', `/proposals/${late}/approve`, {
      replaces: [],
      level: 'user',
    });
    expect((await texts()).sort()).toEqual(['Later.', 'New.']);
  });

  it('keeps a proposal waiting when the list is full', async () => {
    const call = await as(['read', 'approve']);
    const one = await call('POST', '', { position: 'coder', text: 'One.' });
    await call('POST', '', { position: 'coder', text: 'Two.' });
    const id = await propose('Three.');
    const full = await call('POST', `/proposals/${id}/approve`, {
      level: 'user',
    });
    expect(full.status).toBe(409);
    expect(await statusOf(id)).toBe('proposed');
    const fits = await call('POST', `/proposals/${id}/approve`, {
      replaces: [one.body.id],
    });
    expect(fits.status).toBe(201);
  });

  it("resolves the inbox notice with the project's last proposal", async () => {
    const call = await as(['read', 'approve']);
    const ids = [await propose('One.'), await propose('Two.')];
    await notifyUser(database.messages, {
      subject: '2 lessons',
      markdown: 'Look',
      metadata: { lessonProposals: 'p1' },
    });
    const notice = async () => (await database.getInbox())[0]!.status;
    await call('POST', `/proposals/${ids[0]}/reject`);
    expect(await notice()).not.toBe('completed');
    await call('POST', `/proposals/${ids[1]}/reject`);
    expect(await notice()).toBe('completed');
  });

  it('keeps a limited token to the proposals of its projects', async () => {
    const own = await propose('Own.');
    const other = await propose('Other.', { projectId: 'p2' });
    const all = await (await as(['read']))('GET', '/proposals');
    expect(all.body.items).toHaveLength(2);

    const limited = await as(['read', 'approve'], ['p1']);
    const { body } = await limited('GET', '/proposals');
    expect(body.items.map((p: { id: string }) => p.id)).toEqual([own]);
    for (const [id, answer] of [
      [other, {}],
      // For every project, so not this token's to approve
      [own, { level: 'user' }],
    ] as const) {
      const { status } = await limited(
        'POST',
        `/proposals/${id}/approve`,
        answer
      );
      expect([403, 404]).toContain(status);
      expect(await statusOf(id)).toBe('proposed');
    }
    const allowed = await limited('POST', `/proposals/${own}/approve`, {});
    expect(allowed.body.level).toBe('project');

    const reader = await as(['read', 'interact']);
    expect((await reader('POST', `/proposals/${other}/reject`)).status).toBe(
      403
    );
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

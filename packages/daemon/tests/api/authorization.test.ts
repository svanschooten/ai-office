import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { HttpServer } from '../../src/api/http-server';
import { allRoutes } from '../../src/api/openapi';
import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import type { Scope } from '@svanschooten/ai-office-core/auth';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

const project = (id: string) => ({
  id,
  description: 'd',
  rootDirectory: '/tmp',
  status: 'executing',
  createdAt: `2026-01-01T00:00:0${id.slice(1)}.000Z`,
  updatedAt: '2026-01-01T00:00:00.000Z',
});

describe('authorization', () => {
  let access: Awaited<ReturnType<typeof testAuth>>;
  let server: Server;
  let url: string;
  let ceo: Record<string, Record<string, ReturnType<typeof vi.fn>>>;
  let publish: ReturnType<typeof vi.fn>;
  let emit: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    access = await testAuth();
    publish = vi.fn().mockResolvedValue(undefined);
    emit = vi.fn().mockResolvedValue(undefined);
    ceo = {
      projects: {
        listProjects: vi.fn(() => [project('p1'), project('p2')]),
        getProject: vi.fn((id: string) =>
          id === 'p1' || id === 'p2' ? project(id) : undefined
        ),
        updateProject: vi.fn(async (id: string) => project(id)),
        submitProject: vi.fn(),
        approveProjectPlan: vi.fn().mockResolvedValue(undefined),
      },
      proposals: {
        changeTeamProposal: vi.fn().mockResolvedValue({
          projectId: 'p1',
          teamId: 'team-p1',
          status: 'proposed',
          project_managers: 1,
          slots: [],
        }),
      },
      inbox: {
        listInbox: vi.fn().mockResolvedValue(
          ['p1', 'p2', undefined].map((projectId, i) => ({
            id: `i${i}`,
            senderId: 's',
            senderName: 's',
            text: 't',
            projectId,
            createdAt: '2026-01-01T00:00:00.000Z',
          }))
        ),
        respondToInbox: vi.fn().mockResolvedValue(undefined),
      },
    };
    const workers = [
      { id: 'w1', config: { name: 'Ada', current_project: 'p1' } },
      { id: 'w2', config: { name: 'Bo', current_project: 'p2' } },
      { id: 'w3', config: { name: 'Cy' } },
    ];
    const app = new HttpServer(
      testApiDeps({
        auth: access.auth,
        daemon: { stop: vi.fn() },
        office: {
          getActiveWorkers: () => new Map(),
          getDatabase: () => ({
            workers: { listActive: async () => workers },
            staffRequests: {
              get: async () => ({ projectId: 'p2' }),
              list: async () =>
                ['p1', 'p2'].map(projectId => ({
                  id: `s-${projectId}`,
                  projectId,
                  positionId: 'tester',
                  count: 1,
                  reason: 'r',
                  requestedBy: 'ceo',
                  lead: false,
                  status: 'proposed',
                  createdAt: '2026-01-01T00:00:00.000Z',
                  updatedAt: '2026-01-01T00:00:00.000Z',
                })),
            },
          }),
        } as never,
        ceo: ceo as never,
        backends: new BackendsStore({ backends: {} }),
        messages: access.database.messages,
        messageBus: { publish },
        eventLog: access.database.events,
        events: { emit },
      })
    ).getApp();
    server = await new Promise<Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });

  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
    await access.database.close();
  });

  const as = async (scopes: Scope[], projects?: string[]) => {
    const { secret } = await access.auth.tokens.create({
      name: scopes.join('+'),
      scopes,
      projects,
    });
    return (method: string, route: string, body?: unknown) =>
      fetch(`${url}${route}`, {
        method,
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...bearer(secret),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
  };

  const concrete = (path: string) => path.replace(/:\w+/g, 'x');

  for (const scope of ['read', 'interact', 'approve', 'admin'] as const) {
    it(`answers 403 to a ${scope} token outside its scope`, async () => {
      const call = await as([scope]);
      for (const route of allRoutes()) {
        const needs = route.access;
        if (needs === 'public' || needs === 'authenticated') continue;
        if (needs === scope) continue;
        const response = await call(
          route.method.toUpperCase(),
          concrete(route.path)
        );
        expect([route.method, route.path, response.status]).toEqual([
          route.method,
          route.path,
          403,
        ]);
      }
    });
  }

  it('gives the scopes of the table to the routes of the table', () => {
    const needs = Object.fromEntries(
      allRoutes().map(r => [`${r.method} ${r.path}`, r.access])
    );
    expect(needs).toMatchObject({
      'get /office/status': 'read',
      'get /inbox': 'read',
      'get /events': 'read',
      'post /messages': 'interact',
      'post /inbox/:id/respond': 'interact',
      'post /projects': 'approve',
      'post /projects/:id/approve-plan': 'approve',
      'put /projects/:id/budget': 'approve',
      'post /office/stop': 'admin',
      'post /positions': 'admin',
      'patch /backends/:id': 'admin',
      'post /tokens': 'admin',
    });
    // Nothing that changes something needs only `read`: a ticket is no
    // change, and neither is a look at what a commit would be. A browser
    // may say for itself whether it is told of what it may read
    expect(
      allRoutes()
        .filter(r => r.method !== 'get' && r.access === 'read')
        .map(r => r.path)
    ).toEqual([
      '/auth/stream-ticket',
      '/notifications/phone',
      '/notifications/phone',
      '/notifications/phone/test',
      '/projects/:id/commits/preview',
    ]);
  });

  it('needs admin to write a template through a proposal', async () => {
    const change = (operation: object) => ({ operations: [operation] });
    const custom = change({ op: 'add_slot', template: 'id: x' });
    const approver = await as(['approve']);
    const path = '/projects/p1/team-proposal';
    expect((await approver('PATCH', path, custom)).status).toBe(403);
    expect(ceo['proposals']!['changeTeamProposal']).not.toHaveBeenCalled();
    const existing = change({ op: 'add_slot', template_id: 'coder' });
    expect((await approver('PATCH', path, existing)).status).toBe(200);
    const admin = await as(['approve', 'admin']);
    expect((await admin('PATCH', path, custom)).status).toBe(200);
  });

  it('keeps a limited token to its projects', async () => {
    const call = await as(['read', 'interact', 'approve', 'admin'], ['p1']);
    const status = async (method: string, route: string, body?: unknown) =>
      (await call(method, route, body)).status;
    const ids = async (route: string) =>
      (
        (await (await call('GET', route)).json()) as { items: { id: string }[] }
      ).items.map(i => i.id);

    expect(await ids('/projects')).toEqual(['p1']);
    expect(await ids('/inbox')).toEqual(['i0']);
    expect(await ids('/staff-requests')).toEqual(['s-p1']);
    expect(await status('GET', '/projects/p1')).toBe(200);
    expect(await status('GET', '/projects/p2')).toBe(403);
    expect(await status('POST', '/projects/p2/approve-plan')).toBe(403);
    expect(await status('POST', '/projects/p1/approve-plan')).toBe(200);
    expect(await status('POST', '/inbox/i1/respond', { response: 'y' })).toBe(
      403
    );
    expect(await status('POST', '/inbox/i2/respond', { response: 'y' })).toBe(
      403
    );
    expect(await status('POST', '/inbox/i0/respond', { response: 'y' })).toBe(
      200
    );
    expect(await status('POST', '/staff-requests/s1/approve')).toBe(403);
    // Not a project's business, or everybody's
    for (const [method, route] of [
      ['GET', '/office/status'],
      ['POST', '/office/stop'],
      ['GET', '/tokens'],
      ['GET', '/backends'],
      ['GET', '/positions'],
      ['GET', '/playbooks'],
      ['GET', '/usage'],
      ['GET', '/messages/board?project=p2'],
      ['GET', '/workers/w2'],
    ] as const) {
      expect([route, await status(method, route)]).toEqual([route, 403]);
    }
    // A position can open the sandbox's network
    const position = { yaml: 'id: x' };
    expect(await status('POST', '/positions', position)).toBe(403);
    expect(await status('PUT', '/positions/coder', position)).toBe(403);
    const submit = { description: 'd', rootDirectory: '/tmp' };
    expect(await status('POST', '/projects', submit)).toBe(403);
    expect(
      await status('PATCH', '/projects/p1', { rootDirectory: '/tmp' })
    ).toBe(403);
    expect(await status('PATCH', '/projects/p1', { name: 'n' })).toBe(200);
  });

  it('lets a limited token write only within its projects', async () => {
    const call = await as(['interact'], ['p1']);
    await access.database.messages.insert({
      id: 'other',
      from: 'ceo',
      to: 'user',
      intent: 'inform',
      subject: 's',
      markdown: 'm',
      projectId: 'p2',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const send = async (fields: object) =>
      (
        await call('POST', '/messages', {
          subject: 's',
          markdown: 'm',
          ...fields,
        })
      ).status;

    for (const refused of [
      { to: 'ceo' },
      { to: 'ceo', projectId: 'p2' },
      { to: 'project:p2', projectId: 'p1' },
      { to: 'pm:p2', projectId: 'p1' },
      { to: 'position:coder@p2', projectId: 'p1' },
      { to: 'worker:Bo', projectId: 'p1' },
      { to: 'worker:w2', projectId: 'p1' },
      { to: 'worker:nobody' },
      // Everyone in a position, whatever their project
      { to: 'worker:coder', projectId: 'p1' },
      { to: 'worker:Cy', projectId: 'p1' },
      { to: 'ceo', projectId: 'p1', replyTo: 'other' },
      { to: 'project:p1' },
    ]) {
      expect([refused, await send(refused)]).toEqual([refused, 403]);
    }
    expect(publish).not.toHaveBeenCalled();
    expect(await send({ to: 'worker:Ada', projectId: 'p1' })).toBe(202);
    expect(await send({ to: 'ceo', projectId: 'p1' })).toBe(202);
  });

  it('keeps what the user asks the CEO in the conversation it replies in', async () => {
    await access.database.messages.insert({
      id: 'answer',
      from: 'ceo',
      to: 'user',
      intent: 'response',
      subject: 's',
      markdown: 'm',
      threadId: 'talk',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const call = await as(['interact']);
    const send = async (to: string) =>
      (
        await call('POST', '/messages', {
          to,
          subject: 's',
          markdown: 'm',
          replyTo: 'answer',
        })
      ).json();
    expect(await send('ceo')).toMatchObject({ threadId: 'talk' });
    expect(publish.mock.lastCall![0]).toMatchObject({ threadId: 'talk' });
    // A worker's mail would wait for what is open before it in there
    expect(await send('worker:Ada')).toMatchObject({ threadId: 'answer' });
    expect(publish.mock.lastCall![0].threadId).toBeUndefined();
  });

  it('shows a limited token only the messages and events of its projects', async () => {
    for (const projectId of ['p1', 'p2', undefined]) {
      await access.database.messages.insert({
        id: `m-${projectId ?? 'none'}`,
        from: 'ceo',
        to: 'user',
        intent: 'inform',
        subject: 's',
        markdown: 'm',
        projectId,
        createdAt: '2026-01-01T00:00:00.000Z',
      });
      await access.database.events.append({
        type: 'project.paused',
        actor: 'user',
        projectId,
        data: {},
      });
    }
    const call = await as(['read'], ['p1']);
    const read = async (route: string) =>
      ((await (await call('GET', route)).json()) as { items: object[] }).items;

    expect(await read('/messages')).toMatchObject([{ id: 'm-p1' }]);
    expect(await read('/messages?project=p2')).toEqual([]);
    expect(await read('/events')).toMatchObject([{ project_id: 'p1' }]);
    expect(await read('/events?project=p2')).toEqual([]);
  });

  it('records who asked for each change, and how it ended', async () => {
    const approver = await as(['approve']);
    const reader = await as(['read']);
    await reader('GET', '/projects');
    await approver('POST', '/projects/p1/approve-plan');
    await reader('POST', '/projects/p2/approve-plan');

    expect(emit.mock.calls.map(([event]) => event)).toEqual([
      {
        type: 'api.mutation',
        actor: 'api',
        projectId: 'p1',
        data: {
          method: 'POST',
          path: '/api/v1/projects/p1/approve-plan',
          route: '/projects/:id/approve-plan',
          resourceId: 'p1',
          status: 200,
          token: 'approve',
          tokenId: expect.any(String),
        },
      },
      expect.objectContaining({
        data: expect.objectContaining({ status: 403, token: 'read' }),
      }),
    ]);
  });

  it('records nothing for callers it does not know', async () => {
    await fetch(`${url}/projects/p1/approve-plan`, { method: 'POST' });
    expect(emit).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { Project } from '@svanschooten/ai-office-core/types';
import type { Scope } from '@svanschooten/ai-office-core/auth';
import { HttpServer } from '../../src/api/http-server';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

const time = (minute: number) =>
  new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const minutes = (n: number) => n * 60_000;

describe('GET /api/v1/projects/results', () => {
  let access: Awaited<ReturnType<typeof testAuth>>;
  let server: Server;
  let url: string;

  beforeEach(async () => {
    access = await testAuth();
    const deps = testApiDeps({
      auth: access.auth,
      ceo: { projects: { listProjects: () => projects } } as never,
      office: { getDatabase: () => access.database } as never,
      eventLog: access.database.events,
    });
    const app = new HttpServer(deps).getApp();
    server = await new Promise<Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/projects/results`;
    projects = [];
  });

  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
    await access.database.close();
  });

  let projects: Project[];
  const add = (
    id: string,
    status: Project['status'],
    extra?: Partial<Project>
  ) => {
    projects.push({
      id,
      status,
      name: id,
      description: '',
      rootDirectory: '/tmp',
      createdAt: time(0),
      updatedAt: time(100),
      ...extra,
    });
  };
  const create = (projectId: string) =>
    access.database.events.append(
      {
        type: 'project.created',
        actor: 'user',
        projectId,
        data: { rootDirectory: '/tmp' },
      },
      time(0)
    );
  const changes = async (
    projectId: string,
    entries: [number, string, string][]
  ) => {
    for (const [minute, from, to] of entries) {
      await access.database.events.append(
        {
          type: 'project.status_changed',
          actor: 'system',
          projectId,
          data: { from, to },
        },
        time(minute)
      );
    }
  };
  const get = async (
    query = '',
    projects?: string[],
    scopes: Scope[] = ['read']
  ) => {
    const { secret } = await access.auth.tokens.create({
      name: 'reader',
      scopes,
      projects,
    });
    return fetch(`${url}${query}`, { headers: bearer(secret) });
  };
  const items = async (response: Response) => {
    expect(response.status).toBe(200);
    const body = (await response.json()) as { items: { id: string }[] };
    return body.items;
  };

  it('counts through the last completion, excluding pauses, approval waits and idle time before a change', async () => {
    add('finished', 'completed');
    await create('finished');
    await changes('finished', [
      [2, 'analyzing', 'proposed'],
      [5, 'proposed', 'staffing'],
      [6, 'staffing', 'planning'],
      [8, 'planning', 'awaiting_plan_approval'],
      [15, 'awaiting_plan_approval', 'executing'],
      [19, 'executing', 'paused'],
      [23, 'paused', 'executing'],
      [24, 'executing', 'completed'],
      [50, 'completed', 'executing'],
      [53, 'executing', 'completed'],
    ]);
    // The notification that follows completion is not its time.
    await access.database.events.append(
      {
        type: 'project.completed',
        actor: 'system',
        projectId: 'finished',
        data: {},
      },
      time(54)
    );
    expect(await items(await get())).toMatchObject([
      {
        id: 'finished',
        completedAt: time(53),
        elapsedMs: minutes(53),
        activeMs: minutes(13),
      },
    ]);
  });

  const task = (minute: number, taskId: string, to: string, from?: string) =>
    access.database.events.append(
      {
        type: from === undefined ? 'task.created' : 'task.updated',
        actor: 'system',
        projectId: 'checkpoint',
        data: { taskId, from, to },
      },
      time(minute)
    );

  const checkpoint = (
    minute: number,
    what: 'reached' | 'approved' | 'change_requested',
    status: 'waiting' | 'passed' | 'open',
    taskId?: string
  ) =>
    access.database.events.append(
      {
        type: 'project.checkpoint',
        actor: what === 'reached' ? 'system' : 'user',
        projectId: 'checkpoint',
        data: { checkpoint: 'C1', what, status, taskId },
      },
      time(minute)
    );

  it.each([
    ['a finished board', 'waiting', minutes(11)],
    ['an unfinished task', 'waiting', null],
    ['a gap in the board history', 'waiting', null],
    ['no board history', 'waiting', null],
    ['a notification only', 'passed', minutes(71)],
  ] as const)(
    'reports at-work time for a checkpoint with %s',
    async (scenario, status, activeMs) => {
      add('checkpoint', 'completed');
      await create('checkpoint');
      await changes('checkpoint', [[2, 'staffing', 'executing']]);
      if (scenario !== 'no board history') {
        await task(3, 'T1', 'review');
        await task(8, 'T1', 'done', 'review');
      }
      if (scenario === 'an unfinished task') await task(9, 'T2', 'ready');
      await checkpoint(10, 'reached', status);
      // A pause wholly inside a known wait should not be subtracted twice.
      if (scenario === 'a finished board') {
        await changes('checkpoint', [
          [20, 'executing', 'paused'],
          [30, 'paused', 'executing'],
        ]);
      }
      if (
        scenario === 'an unfinished task' ||
        scenario === 'a gap in the board history'
      ) {
        await task(35, 'T2', 'done', 'ready');
      }
      if (status === 'waiting') await checkpoint(70, 'approved', 'passed');
      await changes('checkpoint', [[71, 'executing', 'completed']]);
      expect(await items(await get())).toMatchObject([
        { id: 'checkpoint', elapsedMs: minutes(71), activeMs },
      ]);
    }
  );

  it.each([
    [false, minutes(17)],
    [true, null],
  ] as const)(
    'replays both final approvals around a change request (other open work: %s)',
    async (otherWork, activeMs) => {
      add('checkpoint', 'completed');
      await create('checkpoint');
      await changes('checkpoint', [[2, 'staffing', 'executing']]);
      await task(3, 'T1', 'review');
      await task(8, 'T1', 'done', 'review');
      await checkpoint(10, 'reached', 'waiting');
      // The answer handler adds the change task before recording the answer.
      await task(69, 'T2', 'ready');
      if (otherWork) await task(69, 'T3', 'ready');
      await checkpoint(70, 'change_requested', 'open', 'T2');
      await task(74, 'T2', 'done', 'ready');
      if (otherWork) await task(74, 'T3', 'done', 'ready');
      await checkpoint(76, 'reached', 'waiting');
      await checkpoint(90, 'approved', 'passed');
      await changes('checkpoint', [[91, 'executing', 'completed']]);
      expect(await items(await get())).toMatchObject([
        { id: 'checkpoint', elapsedMs: minutes(91), activeMs },
      ]);
    }
  );

  it('counts staffing from creation for a small job included with all', async () => {
    add('job', 'completed', { kind: 'job' });
    await create('job');
    await changes('job', [
      [2, 'staffing', 'executing'],
      [5, 'executing', 'completed'],
    ]);
    expect(await items(await get('?all=true'))).toMatchObject([
      { id: 'job', elapsedMs: minutes(5), activeMs: minutes(5) },
    ]);
  });

  it('shows only recorded durations when transitions or completion are missing', async () => {
    add('legacy', 'completed');
    add('gap', 'completed');
    add('unrecorded', 'completed');
    await access.database.events.append(
      {
        type: 'project.completed',
        actor: 'system',
        projectId: 'legacy',
        data: {},
      },
      time(4)
    );
    await create('gap');
    await changes('gap', [
      [2, 'analyzing', 'proposed'],
      [5, 'executing', 'completed'],
    ]);
    expect(await items(await get())).toMatchObject([
      {
        id: 'gap',
        completedAt: time(5),
        elapsedMs: minutes(5),
        activeMs: null,
      },
      {
        id: 'legacy',
        completedAt: time(4),
        elapsedMs: minutes(4),
        activeMs: null,
      },
      { id: 'unrecorded', completedAt: null, elapsedMs: null, activeMs: null },
    ]);
  });

  it('includes completed and completed-then-archived projects, not reopened unfinished or archived failures', async () => {
    add('normal', 'completed');
    add('archived', 'archived');
    add('unfinished', 'executing');
    add('cancelled', 'archived');
    add('job', 'completed', { kind: 'job' });
    add('routine', 'completed');
    add('stored-run', 'completed');
    for (const id of [
      'normal',
      'archived',
      'job',
      'routine',
      'stored-run',
      'unfinished',
    ]) {
      await changes(id, [[id === 'normal' ? 1 : 2, 'executing', 'completed']]);
    }
    await changes('archived', [[7, 'completed', 'archived']]);
    await changes('unfinished', [[3, 'completed', 'executing']]);
    await changes('cancelled', [
      [1, 'executing', 'completed'],
      [3, 'completed', 'executing'],
      [5, 'executing', 'cancelled'],
      [6, 'cancelled', 'archived'],
    ]);
    const routine = await access.database.routines.add({
      name: 'Daily project',
      kind: 'project',
      description: 'Run me',
      rootDirectory: '/tmp',
      schedule: { at: ['00:00'] },
      status: 'on',
      failures: 0,
      officeFiles: '',
      createdAt: time(0),
    });
    await access.database.routines.saveRun({
      routineId: routine.id,
      number: 1,
      projectId: 'stored-run',
      startedAt: time(0),
      outcome: 'running',
      cost: 0,
      tokens: 0,
    });
    // History still marks a run after its routine has been removed.
    await access.database.events.append(
      {
        type: 'routine.run',
        actor: 'system',
        projectId: 'routine',
        data: { routine: 'R1', run: 1, outcome: 'completed' },
      },
      time(3)
    );
    expect((await items(await get())).map(p => p.id)).toEqual([
      'archived',
      'normal',
    ]);
    expect((await items(await get('?all=true'))).map(p => p.id)).toEqual([
      'archived',
      'job',
      'routine',
      'stored-run',
      'normal',
    ]);
    expect((await get('?all=sometimes')).status).toBe(400);
  });

  it('applies project list visibility and keeps priced and unpriced usage distinguishable', async () => {
    add('visible', 'completed', { name: 'Visible' });
    add('hidden', 'completed');
    for (const [projectId, model, cost] of [
      ['visible', 'mixed', 0.25],
      ['visible', 'mixed', undefined],
      ['visible', 'free', 0],
      ['hidden', 'hidden-model', undefined],
    ] as const) {
      await access.database.usage.insert({
        projectId,
        backend: 'backend',
        model,
        cost,
        steps: 2,
        inputTokens: 10,
        outputTokens: 2,
        cachedTokens: 1,
        durationMs: 1,
        ok: true,
      });
    }
    expect(await items(await get('?all=true', ['visible']))).toMatchObject([
      {
        id: 'visible',
        name: 'Visible',
        totals: {
          calls: 3,
          requests: 6,
          inputTokens: 30,
          outputTokens: 6,
          cachedTokens: 3,
          cost: 0.25,
        },
        models: [
          { backend: 'backend', model: 'free', unpricedCalls: 0 },
          { backend: 'backend', model: 'mixed', unpricedCalls: 1 },
        ],
      },
    ]);
    expect(await items(await get('', ['unlisted']))).toEqual([]);
    expect((await get('', ['visible'], ['interact'])).status).toBe(403);
  });
});

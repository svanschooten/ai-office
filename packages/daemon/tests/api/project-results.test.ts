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

  const turn = (projectId: string, start: number, end: number) =>
    access.database.usage.insert(
      {
        projectId,
        backend: 'backend',
        model: 'model',
        steps: 1,
        inputTokens: 1,
        outputTokens: 1,
        cachedTokens: 0,
        durationMs: minutes(end - start),
        ok: true,
      },
      time(end)
    );

  it('counts until the last completion, and only turns as work', async () => {
    add('finished', 'completed');
    await changes('finished', [
      [24, 'executing', 'completed'],
      [50, 'completed', 'executing'],
      [53, 'executing', 'completed'],
    ]);
    // Two at once, one within another, and one after a wait
    await turn('finished', 5, 10);
    await turn('finished', 8, 14);
    await turn('finished', 9, 10);
    await turn('finished', 50, 53);
    expect(await items(await get())).toMatchObject([
      {
        id: 'finished',
        completedAt: time(53),
        elapsedMs: minutes(53),
        activeMs: minutes(12),
      },
    ]);
  });

  it('takes what is there for projects with less history', async () => {
    add('older', 'completed');
    add('unrecorded', 'completed');
    await access.database.events.append(
      {
        type: 'project.completed',
        actor: 'system',
        projectId: 'older',
        data: {},
      },
      time(4)
    );
    expect(await items(await get())).toMatchObject([
      { id: 'older', completedAt: time(4), elapsedMs: minutes(4), activeMs: 0 },
      { id: 'unrecorded', completedAt: null, elapsedMs: null, activeMs: 0 },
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

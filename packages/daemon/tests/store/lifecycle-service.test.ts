import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OfficeDatabase } from '../../src/store/office-database';
import { LifecycleService } from '../../src/store/lifecycle-service';
import { EventBus } from '../../src/runtime/event-bus';
import { InvalidTransition } from '@svanschooten/ai-office-core/lifecycle';
import type { Project } from '@svanschooten/ai-office-core/types';
import type { WorkerConfig } from '../../src/store/repositories/workers';

const project = (over: Partial<Project> = {}): Project => ({
  id: 'p1',
  description: 'Build',
  rootDirectory: '/work',
  status: 'executing',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('LifecycleService', () => {
  let db: OfficeDatabase;
  let bus: EventBus;
  let lifecycle: LifecycleService;
  let heard: string[];

  beforeEach(async () => {
    db = new OfficeDatabase(':memory:');
    await db.initializeSchema();
    bus = new EventBus(db.events);
    heard = [];
    bus.subscribe(event => void heard.push(event.type));
    lifecycle = new LifecycleService({ database: db, events: bus });
  });
  afterEach(() => db.close());

  it('saves the new state and its event together', async () => {
    const p = project();
    await db.projects.save(p);
    await lifecycle.project(p, 'complete', 'ceo');

    expect(p.status).toBe('completed');
    expect((await db.projects.get('p1'))?.status).toBe('completed');
    const [event] = await db.events.list();
    expect(event).toMatchObject({
      type: 'project.status_changed',
      actor: 'ceo',
      projectId: 'p1',
      data: { from: 'executing', to: 'completed' },
    });
    expect(heard).toEqual(['project.status_changed']);
  });

  it('changes nothing when the transition is not allowed', async () => {
    const p = project({ status: 'proposed' });
    await db.projects.save(p);
    await expect(
      lifecycle.project(p, 'complete', 'ceo')
    ).rejects.toBeInstanceOf(InvalidTransition);
    expect(p.status).toBe('proposed');
    expect((await db.projects.get('p1'))?.status).toBe('proposed');
    expect(await db.events.list()).toEqual([]);
    expect(heard).toEqual([]);
  });

  it('rolls back the state if the event cannot be recorded', async () => {
    const p = project();
    await db.projects.save(p);
    const broken = new LifecycleService({
      database: db,
      events: {
        emit: () => Promise.resolve(undefined),
        appendIn: () => Promise.reject(new Error('log is full')),
        publish: () => {},
      },
    });
    await expect(broken.project(p, 'complete', 'ceo')).rejects.toThrow(
      'log is full'
    );
    expect(p.status).toBe('executing');
    expect((await db.projects.get('p1'))?.status).toBe('executing');
  });

  it('remembers where a project was paused and resumes there', async () => {
    const p = project();
    await db.projects.save(p);
    await lifecycle.project(p, 'pause', 'user');
    expect(p).toMatchObject({ status: 'paused', pausedFrom: 'executing' });
    expect((await db.projects.get('p1'))?.pausedFrom).toBe('executing');

    await lifecycle.project(p, 'resume', 'user');
    expect(p.status).toBe('executing');
    expect(p.pausedFrom).toBeUndefined();
    expect((await db.projects.get('p1'))?.pausedFrom).toBeUndefined();
  });

  it('moves a team and a worker, and records both', async () => {
    await db.projects.save(project());
    const team = { projectId: 'p1', analysis: {}, status: 'proposed' as const };
    await db.teams.save('team-p1', team);
    await lifecycle.team('team-p1', team, 'approve', 'user');
    expect((await db.teams.list()).get('team-p1')?.status).toBe('approved');
    await expect(
      lifecycle.teamTo('team-p1', team, 'proposed', 'user')
    ).rejects.toBeInstanceOf(InvalidTransition);

    await db.workers.saveConfig({
      id: 'worker-ada-1',
      name: 'Ada',
      position: 'coder',
      root_directory: '/work',
      backend: 'ollama',
      model: 'llama3',
      brave_mode: false,
      spawned_by: 'ceo',
      spawned_at: '2026-01-01T00:00:00.000Z',
      status: 'active',
    } as WorkerConfig);
    expect((await db.workers.get('worker-ada-1'))?.status).toBe('hired');
    await lifecycle.worker('worker-ada-1', 'ready');
    await lifecycle.worker('worker-ada-1', 'start');
    expect((await db.workers.get('worker-ada-1'))?.status).toBe('working');
    await expect(
      lifecycle.worker('worker-ada-1', 'ready')
    ).rejects.toBeInstanceOf(InvalidTransition);

    expect(heard).toEqual([
      'team.status_changed',
      'worker.status_changed',
      'worker.status_changed',
    ]);
  });
});

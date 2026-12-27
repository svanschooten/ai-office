import { DocRepository } from '../../src/store/repositories/docs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { OfficeDatabase } from '../../src/store/office-database';
import { WorkerStore } from '../../src/store/worker-store';
import type { Project } from '@svanschooten/ai-office-core/types';

const project = (over: Partial<Project> = {}): Project => ({
  id: 'p1',
  name: 'Site',
  namedByUser: true,
  description: 'Build a site',
  status: 'proposed',
  rootDirectory: '/work/site',
  teamId: 'team-p1',
  details: 'Details',
  questions: ['Which colour?'],
  answers: { 'Which colour?': 'Blue' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  ...over,
});

const workerConfig = {
  id: 'worker-ada-1',
  name: 'Ada',
  position: 'coder',
  team: 'team-p1',
  root_directory: '/work/site',
  backend: 'ollama',
  model: 'llama3',
  brave_mode: false,
  spawned_by: 'ceo' as const,
  spawned_at: '2026-01-01T00:00:00.000Z',
  status: 'active' as const,
  current_project: 'p1',
};

const message = (id: string, priority = 50) => ({
  id,
  type: 'TASK',
  sender: 'ceo',
  payload: { n: id },
  priority,
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('OfficeDatabase', () => {
  let dir: string;
  let file: string;
  let store: OfficeDatabase;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-store-'));
    file = path.join(dir, 'office.db');
    store = new OfficeDatabase(file);
    await store.initializeSchema();
  });

  afterEach(async () => {
    await store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const reopen = async () => {
    await store.close();
    store = new OfficeDatabase(file);
    await store.initializeSchema();
  };

  it('keeps every project field, including createdAt', async () => {
    await store.projects.save(project());
    await reopen();
    expect(await store.projects.get('p1')).toEqual(project());
    expect(await store.projects.list()).toHaveLength(1);
  });

  it('keeps each playbook version once, as it was first saved', async () => {
    const playbook = {
      id: 'write-tests',
      title: 'Writing tests',
      when: 'Before you change code that has tests',
      body: 'Write the test first.',
    };
    await store.playbookVersions.save('v1', playbook);
    await store.playbookVersions.save('v1', { ...playbook, body: 'Other.' });
    await reopen();
    expect(await store.playbookVersions.get('v1')).toEqual(playbook);
    expect(await store.playbookVersions.get('v2')).toBeUndefined();
  });

  it('keeps analyses and team proposals with their slots', async () => {
    const analysis = {
      formal_name: 'Site',
      team_composition: [
        { position_id: 'coder', count: 2, reason: 'code' },
        { position_id: 'tester', count: 1, reason: 'tests' },
      ],
    };
    await store.projects.save(project());
    await store.projects.setAnalysis('p1', analysis);
    await store.teams.save('team-p1', {
      projectId: 'p1',
      analysis,
      status: 'awaiting_approval',
    });
    // Saving the project again keeps the analysis
    await store.projects.save(project({ status: 'staffing' }));
    await reopen();

    expect((await store.projects.listAnalyses()).get('p1')).toEqual(analysis);
    expect((await store.teams.list()).get('team-p1')).toEqual({
      projectId: 'p1',
      analysis,
      status: 'awaiting_approval',
    });
    expect(await store.teams.slots('team-p1')).toEqual([
      { positionId: 'coder', count: 2, reason: 'code' },
      { positionId: 'tester', count: 1, reason: 'tests' },
    ]);

    // Deleting the project removes its teams
    await store.projects.delete('p1');
    expect((await store.teams.list()).size).toBe(0);
  });

  it('keeps workers, their state, conversation, queue and inbox', async () => {
    const worker = new WorkerStore(store, workerConfig.id);
    await worker.updateState(workerConfig.id, { status: 'idle' }, workerConfig);
    await worker.updateState(workerConfig.id, {
      awaitingInput: true,
      lastQuestion: 'Why?',
    });
    await worker.addConversationMessage('user', 'hi');
    await worker.addConversationMessage('assistant', 'hello', { t: 1 });
    await store.queue.enqueue(workerConfig.id, message('m1'));
    await worker.addToInbox({
      id: 'i1',
      from: 'ceo',
      to: `worker:${workerConfig.id}`,
      intent: 'request',
      subject: 'Task',
      markdown: 'Do it',
      status: 'pending',
      createdAt: 'now',
      receivedAt: 'now',
    });
    await reopen();

    const again = new WorkerStore(store, workerConfig.id);
    const state = await again.getState(workerConfig.id);
    expect(state).toMatchObject({
      status: 'idle',
      awaitingInput: true,
      lastQuestion: 'Why?',
      currentProject: 'p1',
      config: workerConfig,
    });
    expect(
      (await again.getConversationHistory()).map(m => [m.role, m.content])
    ).toEqual([
      ['user', 'hi'],
      ['assistant', 'hello'],
    ]);
    // A pending inbox message is a queued message
    expect((await again.getMessages()).map(m => m.id)).toEqual(['m1', 'i1']);
    expect((await again.getInbox()).map(m => m.id)).toEqual(['i1']);
    expect((await store.workers.listActive()).map(w => w.id)).toEqual([
      workerConfig.id,
    ]);

    await again.updateState(workerConfig.id, { status: 'terminated' });
    expect(await store.workers.listActive()).toEqual([]);
  });

  it('orders queues by priority, then insertion, per owner', async () => {
    await store.queue.enqueue('ceo', message('low', 10));
    await store.queue.enqueue('ceo', message('a'));
    await store.queue.enqueue('ceo', message('b'));
    await store.queue.enqueue('ceo', message('high', 90));
    await store.queue.enqueue('worker-x', message('other'));
    expect((await store.getMessages()).map(m => m.id)).toEqual([
      'high',
      'a',
      'b',
      'low',
    ]);
    await store.messages.setStatus('a', 'completed');
    expect((await store.getMessages()).map(m => m.id)).toEqual([
      'high',
      'b',
      'low',
    ]);
    expect((await store.queue.list('worker-x')).map(m => m.id)).toEqual([
      'other',
    ]);
  });

  const section = (text: string, embedding: number[]) => ({
    heading: '',
    text,
    hash: text,
    embedding,
  });

  it('searches documents only within a scope and vector size', async () => {
    await store.docs.put('/a', '/a/x.md', 'h', [section('x', [1, 0])]);
    await store.docs.put('/b', '/b/z.md', 'h', [section('z', [1, 0])]);
    const hits = await store.docs.search('/a', [1, 0]);
    expect(hits.map(h => h.path)).toEqual(['/a/x.md']);
    expect(hits[0]!.distance).toBeCloseTo(0);
    expect(await store.docs.getHash('/a', '/a/x.md')).toBe('h');
    expect(await store.docs.search('/a', [1, 0, 0])).toEqual([]);

    await store.docs.remove('/a', '/a/x.md');
    expect(await store.docs.search('/a', [1, 0])).toEqual([]);
    expect(await store.docs.listPaths('/a')).toEqual([]);
  });

  it('rebuilds the index for another vector size', async () => {
    await store.docs.put('/a', '/a/x.md', 'h', [section('x', [1, 0])]);
    await store.docs.put('/a', '/a/y.md', 'h', [section('y', [1, 0, 0])]);

    // The old vectors are gone, so their files are indexed again
    expect(await store.docs.listPaths('/a')).toEqual(['/a/y.md']);
    const hits = await store.docs.search('/a', [1, 0, 0]);
    expect(hits.map(h => h.text)).toEqual(['y']);
  });

  it('keeps the vectors of unchanged sections', async () => {
    await store.docs.put('/a', '/a/x.md', 'h1', [
      section('same', [1, 0]),
      section('old', [0, 1]),
    ]);

    await store.docs.put('/a', '/a/x.md', 'h2', [
      { heading: '', text: 'same', hash: 'same' },
      section('new', [0, 1]),
    ]);

    const hits = await store.docs.search('/a', [1, 0]);
    expect(hits.map(h => h.text)).toEqual(['same', 'new']);
    expect(hits[0]!.distance).toBeCloseTo(0);
    await expect(
      store.docs.put('/a', '/a/x.md', 'h3', [
        { heading: '', text: 'unknown', hash: 'unknown' },
      ])
    ).rejects.toThrow('No vector');
  });

  it('finds a project crowded out of the vector index neighbours', async () => {
    // Search through the index from the first chunk on
    const docs = new DocRepository(store.db, 0);
    for (let i = 0; i < 60; i++) {
      await store.docs.put('/big', `/big/${i}.md`, 'h', [
        section(`big ${i}`, [1, i / 1000]),
      ]);
    }
    await store.docs.put('/small', '/small/a.md', 'h', [
      section('small', [0, 1]),
    ]);

    expect((await docs.search('/small', [1, 0], 3)).map(h => h.text)).toEqual([
      'small',
    ]);
    expect((await docs.search('/big', [1, 0], 1)).map(h => h.text)).toEqual([
      'big 0',
    ]);
  });
});

describe('an office still on 0.1.0', () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-old-'));
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  const oldDb = () => path.join(home, 'ceo.db');
  const open = () =>
    new OfficeDatabase(path.join(home, 'office.db'), { oldDb: oldDb() });

  it('is not given an empty database, so that 0.2 can still import it', async () => {
    fs.writeFileSync(oldDb(), 'projects');
    const store = open();
    await expect(store.initializeSchema()).rejects.toThrow(
      'Start version 0.2.1 once'
    );
    // At version 0 the import of 0.2 runs
    expect(await store.db.version()).toBe(0);
    await store.close();

    fs.rmSync(oldDb());
    const fresh = open();
    await fresh.initializeSchema();
    expect(await fresh.projects.list()).toEqual([]);
    await fresh.close();
  });

  it('opens as usual once it was imported, the old file left in place', async () => {
    const imported = open();
    await imported.initializeSchema();
    await imported.projects.save(project());
    await imported.close();

    fs.writeFileSync(oldDb(), 'projects');
    const again = open();
    await again.initializeSchema();
    expect((await again.projects.list()).map(p => p.id)).toEqual(['p1']);
    await again.close();
  });
});

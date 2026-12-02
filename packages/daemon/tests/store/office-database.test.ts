import { DocRepository } from '../../src/store/repositories/docs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createClient } from '@libsql/client';
import { OfficeDatabase } from '../../src/store/office-database';
import { WorkerStore } from '../../src/store/worker-store';
import type { Project } from '@ai-office/core/types';

const project = (over: Partial<Project> = {}): Project => ({
  id: 'p1',
  name: 'Site',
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

describe('legacy import', () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-legacy-'));
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** A ceo.db and a worker.db with the pre-021 schemas. */
  async function writeLegacyStores() {
    const ceo = createClient({ url: `file:${path.join(home, 'ceo.db')}` });
    await ceo.batch([
      `CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
        path TEXT NOT NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE message_queue (id TEXT PRIMARY KEY, type TEXT NOT NULL,
        sender TEXT NOT NULL, payload TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 50,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE questions (id TEXT PRIMARY KEY, sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL, text TEXT NOT NULL, project_id TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE inbox (id TEXT PRIMARY KEY, from_address TEXT NOT NULL,
        to_address TEXT NOT NULL, intent TEXT NOT NULL, subject TEXT NOT NULL,
        markdown TEXT NOT NULL, reply_to TEXT,
        status TEXT NOT NULL DEFAULT 'pending', metadata TEXT,
        created_at TEXT NOT NULL,
        received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `INSERT INTO projects (id, name, description, status, path, updated_at)
        VALUES ('p1', 'Site', 'Build', 'executing', '/work/site', '2026-01-02 03:04:05')`,
      `INSERT INTO message_queue (id, type, sender, payload, priority)
        VALUES ('m1', 'ANALYZE_PROJECT', 'SYSTEM', '{"projectId":"p1"}', 80)`,
      `INSERT INTO questions (id, sender_id, sender_name, text, project_id)
        VALUES ('q1', 'worker-ada-1', 'Ada', 'Which colour?', 'p1')`,
      `INSERT INTO inbox (id, from_address, to_address, intent, subject, markdown, created_at)
        VALUES ('i1', 'ceo', 'user', 'inform', 'Hi', 'Hello', '2026-01-01T00:00:00Z')`,
    ]);
    ceo.close();

    const workerDir = path.join(home, 'workers', workerConfig.id);
    fs.mkdirSync(workerDir, { recursive: true });
    const worker = createClient({
      url: `file:${path.join(workerDir, 'worker.db')}`,
    });
    await worker.batch([
      `CREATE TABLE worker_state (id TEXT PRIMARY KEY, status TEXT NOT NULL,
        current_project TEXT, awaiting_input BOOLEAN DEFAULT 0,
        last_question TEXT, config TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE conversation_history (id INTEGER PRIMARY KEY AUTOINCREMENT,
        role TEXT NOT NULL, content TEXT NOT NULL,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP, metadata TEXT)`,
      `CREATE TABLE message_queue (id TEXT PRIMARY KEY, type TEXT NOT NULL,
        sender TEXT NOT NULL, payload TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 50,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      {
        sql: `INSERT INTO worker_state (id, status, current_project, config)
          VALUES (?, 'idle', 'p1', ?)`,
        args: [workerConfig.id, JSON.stringify(workerConfig)],
      },
      `INSERT INTO conversation_history (role, content) VALUES ('user', 'hi')`,
      `INSERT INTO message_queue (id, type, sender, payload)
        VALUES ('w1', 'TASK', 'ceo', '{}')`,
    ]);
    worker.close();
  }

  const open = () =>
    new OfficeDatabase(path.join(home, 'office.db'), {
      legacy: {
        ceoDb: path.join(home, 'ceo.db'),
        workersDir: path.join(home, 'workers'),
      },
    });

  it('imports the old stores into a new office.db once', async () => {
    await writeLegacyStores();
    const store = open();
    await store.initializeSchema();

    expect(await store.projects.get('p1')).toMatchObject({
      name: 'Site',
      status: 'executing',
      rootDirectory: '/work/site',
      createdAt: '2026-01-02T03:04:05.000Z',
    });
    expect((await store.getMessages()).map(m => [m.id, m.payload])).toEqual([
      ['m1', { projectId: 'p1' }],
    ]);
    expect(await store.messages.get('q1')).toMatchObject({
      subject: 'Question',
      status: 'awaiting_user',
      projectId: 'p1',
    });
    // The user's inbox holds their messages and the questions waiting for them
    expect((await store.getInbox()).map(m => m.id)).toEqual(['q1', 'i1']);

    const worker = new WorkerStore(store, workerConfig.id);
    expect(await worker.getState(workerConfig.id)).toMatchObject({
      status: 'idle',
      config: workerConfig,
    });
    expect((await worker.getConversationHistory()).map(m => m.content)).toEqual(
      ['hi']
    );
    expect((await worker.getMessages()).map(m => m.id)).toEqual(['w1']);
    await store.close();

    // Reopening never imports again
    const again = open();
    await again.initializeSchema();
    expect(await again.getMessages()).toHaveLength(1);
    await again.close();
  });

  it('retries the import when it failed, leaving office.db empty', async () => {
    fs.writeFileSync(path.join(home, 'ceo.db'), 'not a database');
    const broken = open();
    await expect(broken.initializeSchema()).rejects.toThrow(
      'Could not import the legacy database'
    );
    expect(await broken.db.version()).toBe(0);
    await broken.close();

    // The user fixes ceo.db; the next start imports it
    fs.rmSync(path.join(home, 'ceo.db'));
    await writeLegacyStores();
    const fixed = open();
    await fixed.initializeSchema();
    expect((await fixed.projects.list()).map(p => p.id)).toEqual(['p1']);
    await fixed.close();
  });

  it('skips an unreadable worker without leaving partial rows', async () => {
    await writeLegacyStores();
    const badDir = path.join(home, 'workers', 'worker-broken-1');
    fs.mkdirSync(badDir, { recursive: true });
    fs.writeFileSync(path.join(badDir, 'worker.db'), 'not a database');

    const store = open();
    await store.initializeSchema();
    expect((await store.workers.listActive()).map(w => w.id)).toEqual([
      workerConfig.id,
    ]);
    expect(await store.workers.get('worker-broken-1')).toBeUndefined();
    await store.close();
  });

  it('does nothing without legacy stores', async () => {
    const store = open();
    await store.initializeSchema();
    expect(await store.projects.list()).toEqual([]);
    await store.close();
  });
});

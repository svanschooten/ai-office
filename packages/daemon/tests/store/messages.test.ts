import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Database } from '../../src/store/database';
import { MIGRATIONS } from '../../src/store/migrations';
import { MessageRepository } from '../../src/store/repositories/messages';
import type { Message } from '@svanschooten/ai-office-core/message';

function msg(id: string, extra: Partial<Message> = {}): Message {
  return {
    id,
    from: 'ceo',
    to: 'worker:w1',
    intent: 'request',
    subject: 'Task',
    markdown: 'Do it',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

describe('MessageRepository', () => {
  let db: Database;
  let repo: MessageRepository;

  beforeEach(async () => {
    db = await Database.open(':memory:');
    repo = new MessageRepository(db);
  });
  afterEach(() => db.close());

  it('gives messages defaults and a strictly increasing seq', async () => {
    await repo.insert(msg('a'));
    await repo.insert(msg('b', { intent: 'inform', replyTo: 'a' }));
    const a = await repo.get('a');
    const b = await repo.get('b');
    expect(a).toMatchObject({ lane: 'task', threadId: 'a', status: 'pending' });
    expect(b).toMatchObject({ lane: 'mail', threadId: 'a', replyTo: 'a' });
    expect(b!.seq).toBeGreaterThan(a!.seq);
  });

  it("finds a recipient's message by its short or mistyped id", async () => {
    const id = '7bd2f35f-3074-4834-905c-115a096a63ea';
    await repo.insert(msg(id));
    await repo.insert(msg('2df34924-b0b4-4301-9b1e-bd930261b708'));
    await repo.insert(
      msg('99999999-0000-4000-8000-000000000000', { to: 'worker:w2' })
    );
    const found = (ref: string, to = 'worker:w1') =>
      repo.findFor(to, ref).then(m => m?.id);
    expect(await found(id)).toBe(id);
    expect(await found('7bd2f35f')).toBe(id);
    expect(await found('7bd2f35f-3074-4834-905c-11a096a63ea')).toBe(id);
    expect(await found(id, 'worker:w2')).toBeUndefined();
    expect(await found('99999999')).toBeUndefined();
    expect(await found('7bd2')).toBeUndefined();
    await repo.insert(msg('7bd2f35f-0000-4000-8000-000000000000'));
    expect(await found('7bd2f35f')).toBeUndefined();
  });

  it('reads an exact id the way a model may write it', async () => {
    await repo.insert(msg('m1'));
    expect((await repo.findFor('worker:w1', ' #m1 '))?.id).toBe('m1');
    expect((await repo.findFor('worker:w1', 'M1'))?.id).toBe('m1');
  });

  it('keeps the first copy when an id is stored twice', async () => {
    expect(await repo.insert(msg('a', { subject: 'First' }))).toBe(true);
    expect(await repo.insert(msg('a', { subject: 'Second' }))).toBe(false);
    expect((await repo.get('a'))?.subject).toBe('First');
  });

  it('orders a queue by priority, then by the order sent', async () => {
    const delivered = { deliveredAt: 'now' };
    await repo.insert(msg('low', { priority: 10 }), delivered);
    await repo.insert(msg('a'), delivered);
    await repo.insert(msg('b'), delivered);
    // Two messages from the same millisecond still have a defined order
    await repo.insert(msg('high', { priority: 90 }), delivered);
    await repo.insert(msg('done'), { ...delivered, status: 'completed' });
    await repo.insert(msg('elsewhere', { to: 'worker:w2' }), delivered);
    expect((await repo.queue('worker:w1')).map(m => m.id)).toEqual([
      'high',
      'a',
      'b',
      'low',
    ]);
  });

  it('lists what no endpoint has taken yet', async () => {
    await repo.insert(msg('a'));
    await repo.insert(msg('b'));
    await repo.markDelivered('a');
    expect((await repo.undelivered('worker:w1')).map(m => m.id)).toEqual(['b']);
  });

  it('answers the board for a project and a thread', async () => {
    await repo.insert(msg('a', { projectId: 'p1' }));
    await repo.insert(msg('b', { to: 'ceo', projectId: 'p1', replyTo: 'a' }));
    await repo.insert(msg('c', { to: 'ceo', projectId: 'p2' }));
    await repo.insert(msg('d', { to: 'project:p1' }));
    expect((await repo.forProject('p1')).map(m => m.id)).toEqual([
      'a',
      'b',
      'd',
    ]);
    expect((await repo.thread('a')).map(m => m.id)).toEqual(['a', 'b']);
  });

  it('searches the last messages of a thread, in the order sent', async () => {
    for (const id of ['a', 'b', 'c', 'd']) {
      await repo.insert(msg(id, { threadId: 't', projectId: 'p1' }));
    }
    await repo.insert(msg('other', { threadId: 'u', projectId: 'p1' }));
    const ids = (rows: { id: string }[]) => rows.map(m => m.id);
    const filter = { projectId: 'p1', threadId: 't' };

    expect(ids(await repo.search(filter, 0, 2))).toEqual(['a', 'b']);
    expect(
      await repo.search({ ...filter, status: ['pending', 'dead'] }, 0, 2)
    ).toHaveLength(2);
    expect(
      await repo.search({ ...filter, status: ['cancelled', 'dead'] }, 0, 2)
    ).toHaveLength(0);
    expect(ids(await repo.search(filter, 0, 2, { latest: true }))).toEqual([
      'c',
      'd',
    ]);
  });

  it('changes a status only from the statuses given', async () => {
    await repo.insert(msg('a'));
    expect(await repo.setStatus('a', 'completed', ['processing'])).toBe(false);
    expect(await repo.setStatus('a', 'completed', ['pending'])).toBe(true);
    expect((await repo.get('a'))?.status).toBe('completed');
  });
});

describe('migration 004 (messages)', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'messages-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('moves the inbox, questions and agent queues into messages', async () => {
    const file = path.join(dir, 'office.db');
    const old = await Database.open(file, MIGRATIONS.slice(0, 3));
    await old.execute(
      `INSERT INTO inbox (id, owner, from_address, to_address, intent, subject,
         markdown, status, metadata, created_at, received_at)
       VALUES ('i1', 'user', 'worker:w1', 'ceo', 'request', 'Question', 'Why?',
         'pending', '{"projectId":"p1"}', '2026-01-01', '2026-01-01'),
        ('i2', 'user', 'ceo', 'user', 'inform', 'Hi', 'Hello', 'pending', NULL,
         '2026-01-02', '2026-01-02'),
        ('i3', 'w1', 'ceo', 'worker:w1', 'delegate', 'Task', 'Go', 'pending',
         NULL, '2026-01-03', '2026-01-03')`
    );
    await old.execute(
      `INSERT INTO agent_queue (id, owner, type, sender, payload, priority, created_at)
       VALUES ('i3', 'w1', 'EXECUTE_TASK', 'ceo', '{}', 50, '2026-01-03'),
        ('t1', 'ceo', 'ANALYZE_PROJECT', 'SYSTEM', '{"projectId":"p1"}', 80,
         '2026-01-04')`
    );
    await old.execute(
      `INSERT INTO questions (id, sender_id, sender_name, text, project_id, created_at)
       VALUES ('q1', 'worker:w2', 'Ada', 'Colour?', 'p1', '2026-01-05')`
    );
    await old.close();

    const db = await Database.open(file);
    const repo = new MessageRepository(db);

    // A question for the user waits for the user
    expect(await repo.get('i1')).toMatchObject({
      status: 'awaiting_user',
      projectId: 'p1',
      lane: 'task',
    });
    expect((await repo.get('q1'))?.metadata).toMatchObject({
      workerName: 'Ada',
    });
    // The queue entry for a bus message is the message itself
    expect((await repo.queue('worker:w1')).map(m => m.id)).toEqual(['i3']);
    // An internal task is a task message to the agent
    expect(await repo.get('t1')).toMatchObject({
      to: 'ceo',
      subject: 'ANALYZE_PROJECT',
      priority: 80,
      metadata: { internal: true, payload: { projectId: 'p1' } },
    });
    expect((await repo.userInbox()).map(m => m.id)).toEqual(['q1', 'i2', 'i1']);

    const tables = await db.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'"
    );
    const names = tables.rows.map(r => r['name']);
    expect(names).not.toContain('inbox');
    expect(names).not.toContain('questions');
    expect(names).not.toContain('agent_queue');
    await db.close();
  });

  it('keeps each recipient of a broadcast and the CEO work not yet done', async () => {
    const file = path.join(dir, 'office.db');
    const old = await Database.open(file, MIGRATIONS.slice(0, 3));
    await old.execute(
      `INSERT INTO inbox (id, owner, from_address, to_address, intent, subject,
         markdown, status, metadata, created_at, received_at)
       VALUES ('b1', 'w1', 'ceo', 'project:p1', 'request', 'Go', 'All', 'pending',
         NULL, '2026-01-01', '2026-01-01'),
        ('b1', 'w2', 'ceo', 'project:p1', 'request', 'Go', 'All', 'pending',
         NULL, '2026-01-01', '2026-01-01'),
        ('r1', 'w3', 'worker:w1', 'worker:developer', 'inform', 'FYI', 'x',
         'pending', NULL, '2026-01-02', '2026-01-02'),
        ('c1', 'user', 'worker:w1', 'ceo', 'request', 'Submit Plan', 'Plan',
         'completed', NULL, '2026-01-03', '2026-01-03')`
    );
    await old.execute(
      `INSERT INTO agent_queue (id, owner, type, sender, payload, priority, created_at)
       VALUES ('b1', 'w2', 'EXECUTE_TASK', 'ceo', '{}', 50, '2026-01-01'),
        ('c1', 'ceo', 'EXECUTE_TASK', 'worker:w1', '{}', 50, '2026-01-03')`
    );
    await old.execute(
      `INSERT INTO questions (id, sender_id, sender_name, text, created_at)
       VALUES ('q1', 'w9', 'Ada', 'Colour?', '2026-01-05')`
    );
    await old.close();

    const db = await Database.open(file);
    const repo = new MessageRepository(db);
    // Both workers still have the broadcast; the one that hadn't run it has
    // it queued
    expect((await repo.mailbox('worker:w1')).map(m => m.id)).toEqual(['b1']);
    expect((await repo.queue('worker:w2')).map(m => m.id)).toEqual(['b1@w2']);
    // A message sent to a role belongs to the worker that got it
    expect((await repo.mailbox('worker:w3')).map(m => m.id)).toEqual(['r1']);
    // The CEO's unprocessed work is back in its queue
    expect((await repo.queue('ceo')).map(m => m.id)).toEqual(['c1']);
    // A question's sender is an address
    expect((await repo.get('q1'))?.from).toBe('worker:w9');
    await db.close();
  });
});

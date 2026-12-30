import { UnknownAddressError } from '@svanschooten/ai-office-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { OfficeDatabase } from '../../src/store/office-database';
import { MessageService } from '../../src/runtime/message-service';
import type { Message } from '@svanschooten/ai-office-core/message';
import type {
  EventInput,
  EventSink,
} from '@svanschooten/ai-office-core/events';
import type { WorkerConfig } from '../../src/store/repositories/workers';

function worker(id: string, name: string, over: Partial<WorkerConfig> = {}) {
  return {
    id,
    name,
    position: 'coder',
    team: 'team-p1',
    root_directory: '/work/site',
    backend: 'ollama',
    model: 'llama3',
    brave_mode: false,
    spawned_by: 'ceo',
    spawned_at: '2026-01-01T00:00:00.000Z',
    status: 'active',
    current_project: 'p1',
    ...over,
  } as WorkerConfig;
}

function msg(id: string, extra: Partial<Message> = {}): Message {
  return {
    id,
    from: 'ceo',
    to: 'worker:worker-ada-1',
    intent: 'request',
    subject: 'Task',
    markdown: 'Do it',
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 20));

describe('MessageService', () => {
  let dir: string;
  let file: string;
  let db: OfficeDatabase;
  let events: EventInput[];
  const sink: EventSink = {
    emit: input => {
      events.push(input);
      return Promise.resolve(undefined);
    },
  };
  const open = async () => {
    const database = new OfficeDatabase(file);
    await database.initializeSchema();
    return database;
  };
  const serviceFor = (database: OfficeDatabase) =>
    new MessageService({
      database: database.db,
      workers: database.workers,
      events: sink,
    });

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'message-service-'));
    file = path.join(dir, 'office.db');
    events = [];
    db = await open();
    await db.workers.saveConfig(worker('worker-ada-1', 'Ada'), 'idle');
    await db.workers.saveConfig(worker('worker-bob-2', 'Bob'), 'idle');
    await db.workers.saveConfig(
      worker('worker-pm-3', 'Pia', { position: 'project-manager' }),
      'idle'
    );
    await db.workers.saveConfig(
      worker('worker-cy-4', 'Cy', {
        position: 'tester',
        current_project: 'p2',
      }),
      'idle'
    );
  });
  afterEach(async () => {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('delivers to a registered endpoint and records the events', async () => {
    const service = serviceFor(db);
    const endpoint = vi.fn().mockResolvedValue(undefined);
    service.register('worker:worker-ada-1', endpoint);
    await service.send(msg('m1'));
    await settle();

    expect(endpoint).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'm1', markdown: 'Do it' })
    );
    expect((await db.messages.get('m1'))?.deliveredAt).toBeDefined();
    expect(events.map(e => e.type)).toEqual([
      'message.sent',
      'message.delivered',
    ]);
  });

  it('keeps a message for an offline recipient and delivers it after a restart', async () => {
    await serviceFor(db).send(msg('m1'));
    await db.close();

    // The daemon comes back
    db = await open();
    const service = serviceFor(db);
    const endpoint = vi.fn().mockResolvedValue(undefined);
    service.register('worker:worker-ada-1', endpoint);
    expect(endpoint).not.toHaveBeenCalled();
    await service.deliverPending('worker:worker-ada-1');
    await settle();

    expect(endpoint).toHaveBeenCalledTimes(1);
    expect(endpoint.mock.calls[0]![0].id).toBe('m1');
    expect((await db.messages.get('m1'))?.deliveredAt).toBeDefined();

    // And only once
    await service.deliverPending('worker:worker-ada-1');
    await settle();
    expect(endpoint).toHaveBeenCalledTimes(1);
  });

  it('delivers again when the handler failed', async () => {
    const service = serviceFor(db);
    service.register(
      'worker:worker-ada-1',
      vi.fn().mockRejectedValue(new Error('boom'))
    );
    await service.send(msg('m1'));
    await settle();
    expect(await db.messages.get('m1')).toMatchObject({
      attempts: 1,
      deliveredAt: undefined,
    });
    expect(events.map(e => e.type)).toContain('message.failed');

    const retry = vi.fn().mockResolvedValue(undefined);
    service.unregister('worker:worker-ada-1');
    service.register('worker:worker-ada-1', retry);
    await service.deliverPending('worker:worker-ada-1');
    await settle();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('keeps messages to the user as the user inbox', async () => {
    await serviceFor(db).send(
      msg('n1', { to: 'user', intent: 'notification', subject: 'Done' })
    );
    expect((await db.getInbox()).map(m => m.id)).toEqual(['n1']);
  });

  it('stores a message before it calls anyone', async () => {
    const service = serviceFor(db);
    let stored: unknown;
    service.register('worker:worker-ada-1', async message => {
      stored = await db.messages.get(message.id);
    });
    await service.send(msg('m1'));
    await settle();
    expect(stored).toMatchObject({ id: 'm1', status: 'pending' });
  });

  describe('addresses', () => {
    it('resolves a worker name to the worker id', async () => {
      const [row] = await serviceFor(db).send(msg('m1', { to: 'worker:ada' }));
      expect(row?.to).toBe('worker:worker-ada-1');
    });

    it('resolves a position in a project to one row per worker', async () => {
      const rows = await serviceFor(db).send(
        msg('m1', { to: 'position:coder@p1' })
      );
      expect(rows.map(r => r.to).sort()).toEqual([
        'worker:worker-ada-1',
        'worker:worker-bob-2',
      ]);
      expect(new Set(rows.map(r => r.id)).size).toBe(2);
      // They are one conversation
      expect(new Set(rows.map(r => r.threadId))).toEqual(new Set(['m1']));
    });

    it('resolves pm:<project> to the manager', async () => {
      const service = serviceFor(db);
      expect((await service.send(msg('m1', { to: 'pm:p1' })))[0]?.to).toBe(
        'worker:worker-pm-3'
      );
      await expect(service.send(msg('m2', { to: 'pm:p2' }))).rejects.toThrow(
        UnknownAddressError
      );
    });

    it("sends pm:<project> to the sender's workstream manager, else the lead", async () => {
      const pm = (id: string, name: string, extra: object) =>
        db.workers.saveConfig(
          worker(id, name, {
            position: 'pm-lean',
            role: 'project_manager',
            ...extra,
          }),
          'idle'
        );
      await pm('worker-lea-6', 'Lea', { lead: true });
      await pm('worker-wes-7', 'Wes', { lead: false, workstream: 'web' });
      await db.workers.saveConfig(
        worker('worker-ada-1', 'Ada', { workstream: 'web' }),
        'idle'
      );
      const service = serviceFor(db);
      const to = async (id: string, from: string) =>
        (await service.send(msg(id, { to: 'pm:p1', from: from as any })))[0]
          ?.to;

      expect(await to('m1', 'worker:worker-ada-1')).toBe('worker:worker-wes-7');
      expect(await to('m2', 'worker:worker-bob-2')).toBe('worker:worker-lea-6');
      expect(await to('m3', 'worker:worker-wes-7')).toBe('worker:worker-lea-6');
    });

    it('sends a project message to the CEO and its workers, not the sender', async () => {
      const rows = await serviceFor(db).send(
        msg('m1', { to: 'project:p1', from: 'worker:worker-ada-1' })
      );
      expect(rows.map(r => r.to).sort()).toEqual([
        'ceo',
        'worker:worker-bob-2',
        'worker:worker-pm-3',
      ]);
    });

    it("resolves worker:<position> to that role in the sender's project", async () => {
      await db.workers.saveConfig(
        worker('worker-dan-5', 'Dan', { position: 'tester' }),
        'idle'
      );
      const service = serviceFor(db);
      // A worker in p1 asking for "the tester" reaches p1's tester only
      expect(
        await service.resolve('worker:tester', 'worker:worker-ada-1')
      ).toEqual(['worker:worker-dan-5']);
      // The CEO reaches every tester
      expect(await service.resolve('worker:tester', 'ceo')).toEqual([
        'worker:worker-cy-4',
        'worker:worker-dan-5',
      ]);
      // A coder asking for coders doesn't get its own message back
      expect(
        await service.resolve('worker:coder', 'worker:worker-ada-1')
      ).toEqual(['worker:worker-bob-2']);
      // Each recipient's row is in its own queue, so it survives a restart
      const stored = await service.send(
        msg('r1', { to: 'worker:coder', from: 'ceo' })
      );
      expect(stored.map(m => m.to)).toEqual([
        'worker:worker-ada-1',
        'worker:worker-bob-2',
      ]);
    });

    describe('from a worker', () => {
      const ada = 'worker:worker-ada-1' as const;
      const note = (id: string, to: string, from: string = ada) =>
        serviceFor(db).send(
          msg(id, { from: from as never, to: to as never, intent: 'inform' })
        );

      it.each([
        'worker:worker-cy-4',
        'worker:Cy',
        'worker:tester',
        'position:tester@p2',
        'pm:p2',
        'project:p2',
      ])('stays in its project: %s', async to => {
        await db.workers.saveConfig(
          worker('worker-pat-5', 'Pat', {
            position: 'project-manager',
            current_project: 'p2',
          }),
          'idle'
        );
        const refused = note('m1', to);
        await expect(refused).rejects.toThrow(UnknownAddressError);
        // It hears whom it can write to, and nobody else's name
        await expect(refused).rejects.toThrow(
          /only to the workers of your own project: Bob \(coder, 'worker-bob-2'\), Pia .*'ceo'.*ask_user/
        );
        for (const id of ['worker-cy-4', 'worker-pat-5']) {
          expect(await db.messages.mailbox(`worker:${id}`)).toEqual([]);
        }
        expect(await db.messages.mailbox('ceo')).toEqual([]);
        // The CEO and the user reach them as before
        expect(
          await serviceFor(db).send(msg('m2', { to: to as never }))
        ).not.toHaveLength(0);
      });

      it('reaches its team, its manager, the CEO and the user', async () => {
        const to = async (id: string, address: string) =>
          (await note(id, address)).map(m => m.to);
        expect(await to('a', 'worker:bob')).toEqual(['worker:worker-bob-2']);
        expect(await to('b', 'pm:p1')).toEqual(['worker:worker-pm-3']);
        expect(await to('c', 'ceo')).toEqual(['ceo']);
        expect(await to('d', 'user')).toEqual(['user']);
        expect(await to('e', ada)).toEqual([ada]);
      });

      it('means the one of its own project where two have a name', async () => {
        await db.workers.saveConfig(
          worker('worker-bob-6', 'Bob', { current_project: 'p2' }),
          'idle'
        );
        const [toOld] = await note('a', 'worker:Bob');
        expect(toOld?.to).toBe('worker:worker-bob-2');
        const [toNew] = await note('b', 'worker:Bob', 'worker:worker-cy-4');
        expect(toNew?.to).toBe('worker:worker-bob-6');
      });

      it('goes by the project it is in now', async () => {
        await db.workers.saveConfig(
          worker('worker-ada-1', 'Ada', { current_project: 'p2' })
        );
        await expect(note('a', 'worker:bob')).rejects.toThrow('your project');
        expect(await note('b', 'worker:cy')).toHaveLength(1);
      });

      it('reaches no worker without a project of its own', async () => {
        for (const [id, name] of [
          ['worker-ida-7', 'Ida'],
          ['worker-ian-8', 'Ian'],
        ] as const) {
          await db.workers.saveConfig(
            worker(id, name, { current_project: undefined }),
            'idle'
          );
        }
        const ida = 'worker:worker-ida-7';
        for (const to of ['worker:ian', 'worker:bob', 'position:coder@p1']) {
          await expect(note('a', to, ida)).rejects.toThrow('only to the CEO');
        }
        await expect(note('b', 'worker:bob', 'worker:gone')).rejects.toThrow(
          UnknownAddressError
        );
        expect(await note('c', 'ceo', ida)).toHaveLength(1);
        await expect(note('d', 'worker:ida')).rejects.toThrow('your own');
      });
    });

    it('records a project message that reaches nobody', async () => {
      const service = serviceFor(db);
      // The CEO writing to a project with no workers yet
      expect(
        await service.send(msg('e1', { from: 'ceo', to: 'project:empty' }))
      ).toEqual([]);
      expect(await db.messages.get('e1')).toBeUndefined();
      expect(events.find(e => e.type === 'message.failed')?.data).toMatchObject(
        { messageId: 'e1', reason: 'no recipients' }
      );
    });

    it('rejects an address that names nobody, and says so in the log', async () => {
      const service = serviceFor(db);
      await expect(
        service.send(msg('m1', { to: 'worker:nobody' }))
      ).rejects.toThrow('no such worker');
      await expect(
        service.send(msg('m2', { to: 'position:cook@p1' }))
      ).rejects.toThrow('nobody holds that position');
      await expect(
        service.send(msg('m3', { to: 'moon:1' as never }))
      ).rejects.toThrow('unknown kind');
      expect(await db.messages.get('m1')).toBeUndefined();
      expect(events.filter(e => e.type === 'message.failed')).toHaveLength(3);
    });
  });

  it('answers what is in a queue and on a project board', async () => {
    const service = serviceFor(db);
    service.register('worker:worker-ada-1', async () => {});
    await service.send(msg('a', { projectId: 'p1' }));
    await service.send(msg('b', { projectId: 'p1', priority: 80 }));
    await service.send(msg('c', { to: 'ceo', projectId: 'p1' }));
    await settle();
    expect(
      (await db.messages.queue('worker:worker-ada-1')).map(m => m.id)
    ).toEqual(['b', 'a']);
    expect((await db.messages.forProject('p1')).map(m => m.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });
});

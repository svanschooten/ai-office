import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Address, Message } from '@svanschooten/ai-office-core/message';
import { OfficeDatabase } from '../../src/store/office-database';
import { MessageLeases } from '../../src/store/repositories/message-leases';
import { MessageRepository } from '../../src/store/repositories/messages';
import { WaitRepository } from '../../src/store/repositories/waits';

function msg(id: string, to: Address): Message {
  return {
    id,
    from: 'ceo',
    to,
    intent: 'request',
    subject: 'Task',
    markdown: 'Do it',
    createdAt: new Date().toISOString(),
  };
}

describe('MessageLeases.withWork', () => {
  let office: OfficeDatabase;
  let leases: MessageLeases;

  beforeEach(async () => {
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    leases = new MessageLeases(office.db);
  });
  afterEach(() => office.close());

  it('finds agents with an open message or a wait, not with only finished ones', async () => {
    const messages = new MessageRepository(office.db);
    await messages.insert(msg('open', 'worker:open'));
    await messages.insert(msg('done', 'worker:done'));
    await office.db.execute(
      `UPDATE messages SET status = 'completed' WHERE id = 'done'`
    );
    await new WaitRepository(office.db).add({
      requestId: 'r1',
      agent: 'worker:waiting',
      peer: 'worker:x',
      deadline: new Date(Date.now() + 60_000).toISOString(),
      createdAt: new Date().toISOString(),
    });

    expect(
      await leases.withWork([
        'worker:open',
        'worker:done',
        'worker:waiting',
        'worker:none',
      ])
    ).toEqual(new Set(['worker:open', 'worker:waiting']));
    expect(await leases.withWork([])).toEqual(new Set());
  });

  it('looks up more agents than fit in one query', async () => {
    const addresses = Array.from(
      { length: 2500 },
      (_, i) => `worker:a${i}` as Address
    );
    const messages = new MessageRepository(office.db);
    // One in each batch of 1000, and the very last
    for (const i of [0, 1500, 2499]) {
      await messages.insert(msg(`m${i}`, addresses[i]!));
    }
    expect(await leases.withWork(addresses)).toEqual(
      new Set(['worker:a0', 'worker:a1500', 'worker:a2499'])
    );
  });
});

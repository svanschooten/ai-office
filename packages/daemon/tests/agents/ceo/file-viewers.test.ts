/** "Goes to" names who a message really reaches, by the bus that delivers it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CEOWorker } from '../../../src/agents/ceo/agent';
import type { Office } from '../../../src/agents/office';
import { MessageService } from '../../../src/runtime/message-service';
import { OfficeDatabase } from '../../../src/store/office-database';
import {
  createTestCEO,
  createTestOffice,
} from '../../../../../tests/helpers/office';

describe('who gets the files of a message', () => {
  let office: Office;
  let ceo: CEOWorker;
  let bus: MessageService;

  beforeEach(async () => {
    const database = new OfficeDatabase(':memory:');
    await database.initializeSchema();
    bus = new MessageService({
      database: database.db,
      workers: database.workers,
    });
    office = createTestOffice({ database, messageBus: bus });
    await office.initialize();
    ceo = createTestCEO(office);
    const now = new Date().toISOString();
    for (const id of ['p1', 'p2']) {
      await office.addProject({
        id,
        name: id,
        description: 'd',
        rootDirectory: '/tmp/none',
        status: 'executing',
        createdAt: now,
        updatedAt: now,
      });
    }
    for (const [name, position, project] of [
      ['Ada', 'coder', 'p1'],
      ['Bob', 'coder', 'p1'],
      ['Pia', 'project-manager', 'p1'],
      ['Cy', 'tester', 'p2'],
    ] as const) {
      await database.workers.saveConfig(
        {
          id: `worker-${name}`,
          name,
          position,
          current_project: project,
          backend: 'b',
          model: 'm',
          root_directory: '/tmp/none',
        } as Parameters<typeof database.workers.saveConfig>[0],
        'idle'
      );
    }
  });
  afterEach(async () => {
    await office.getDatabase().close();
  });

  const who = async (to: string, intent?: 'inform' | 'request') =>
    (
      await ceo.fileViewers({
        for: 'message',
        project: 'p1',
        to,
        ...(intent === undefined ? {} : { intent }),
      })
    )
      .map(v => v.who)
      .sort();

  /** To whom the bus stores it. */
  const sentTo = async (to: string) =>
    (
      await bus.send({
        id: `m-${to}`,
        from: 'user',
        to: to as 'ceo',
        subject: 's',
        markdown: 'x',
        intent: 'inform',
        createdAt: new Date().toISOString(),
      })
    )
      .map(m => m.to)
      .sort();

  it('names one worker for a note to one worker, and not the CEO', async () => {
    expect(await who('worker:ada')).toEqual(['Ada']);
    expect(await who('worker:worker-Bob', 'request')).toEqual(['Bob']);
    expect(await sentTo('worker:ada')).toEqual(['worker:worker-Ada']);
  });

  it('follows positions, the manager and a whole project as the bus does', async () => {
    expect(await who('position:coder@p1')).toEqual(['Ada', 'Bob']);
    expect(await who('pm:p1')).toEqual(['Pia']);
    expect(await who('project:p1', 'request')).toEqual(
      ['Ada', 'Bob', 'CEO', 'Pia']
        .map(n => (n === 'CEO' ? 'The CEO' : n))
        .sort()
    );
    // The CEO only records a note: its model doesn't get it
    expect(await who('project:p1')).toEqual(['Ada', 'Bob', 'Pia']);
    expect(await sentTo('project:p1')).toContain('ceo');
  });

  it('names the CEO for what asks it something, and nobody for a note', async () => {
    expect(await who('ceo', 'request')).toEqual(['The CEO']);
    expect(await who('ceo', 'inform')).toEqual([]);
  });

  it('refuses an address that reaches nobody', async () => {
    await expect(who('worker:Zed')).rejects.toThrow(
      'Cannot send to worker:Zed: no such worker or position'
    );
  });
});

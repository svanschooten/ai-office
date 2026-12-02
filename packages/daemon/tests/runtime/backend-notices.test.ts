import { describe, it, expect, afterEach, vi } from 'vitest';
import { OfficeDatabase } from '../../src/store/office-database';
import { BackendFaults } from '../../src/runtime/backend-faults';
import { reportBackendFault } from '../../src/runtime/backend-notices';
import { NO_EVENTS } from '@ai-office/core/events';

describe('backend notices', () => {
  let office: OfficeDatabase | undefined;
  afterEach(async () => {
    await office?.close();
  });

  const setUp = async () => {
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    return office;
  };
  /** A fresh set of faults, as after a restart of the daemon. */
  const faults = (db: OfficeDatabase) =>
    new BackendFaults(fault =>
      reportBackendFault(db.messages, NO_EVENTS, fault)
    );
  const failure = {
    kind: 'fatal',
    reason: 'auth',
    message: 'bad key',
  } as const;
  const notices = async (db: OfficeDatabase) =>
    (await db.messages.mailbox('user')).filter(
      m => m.metadata?.['backend'] === 'fake'
    );

  it('does not tell again after a restart', async () => {
    const db = await setUp();
    faults(db).report('fake', 'm1', failure);
    await vi.waitFor(async () => expect(await notices(db)).toHaveLength(1));

    faults(db).report('fake', 'm1', failure);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(await notices(db)).toHaveLength(1);
  });

  it('tells again when the fault returns after a resume', async () => {
    const db = await setUp();
    const known = faults(db);
    known.report('fake', 'm1', failure);
    await vi.waitFor(async () => expect(await notices(db)).toHaveLength(1));

    await new Promise(resolve => setTimeout(resolve, 5));
    expect(known.clear('fake')).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 5));
    known.report('fake', 'm1', failure);
    await vi.waitFor(async () => expect(await notices(db)).toHaveLength(2));
  });
});

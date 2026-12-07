import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { CEOWorker } from '../../../src/agents/ceo/agent';
import type { Office } from '../../../src/agents/office';
import type { Message, StoredMessage } from '@ai-office/core/message';
import { createTestCEO, createTestOffice } from '../../../../../tests/helpers/office';

/** A stored message for the CEO. */
function stored(
  fields: Partial<StoredMessage> & { id: string }
): StoredMessage {
  const now = new Date().toISOString();
  return {
    seq: 1,
    from: 'worker:w1',
    to: 'ceo',
    intent: 'request',
    lane: 'task',
    subject: 'Question from w1',
    markdown: 'Which database?',
    threadId: fields.id,
    status: 'reserved',
    attempts: 0,
    availableAt: now,
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
}

describe('CEO requests from workers', () => {
  let office: Office;
  let ceo: CEOWorker;
  const received: Message[] = [];

  beforeEach(async () => {
    office = createTestOffice();
    await office.initialize();
    ceo = createTestCEO(office);
    received.length = 0;
    office.getMessageBus().register('worker:w1', async m => {
      received.push(m);
    });
  });

  afterEach(async () => {
    await office.getDatabase().close();
  });

  it('answers a worker request with its model, linked to the project', async () => {
    const generate = vi.fn().mockResolvedValue({ text: 'Use SQLite' });
    (ceo as any).mastraAgent = { generate };

    await ceo.runTurn({
      id: 'turn',
      task: stored({ id: 'q1', projectId: 'p1' }),
      mail: [],
      questions: {},
    });
    await vi.waitFor(() => expect(received).toHaveLength(1));

    expect(String(generate.mock.calls[0]![0][0])).toContain('Which database?');
    expect(received[0]).toMatchObject({
      from: 'ceo',
      intent: 'response',
      replyTo: 'q1',
      markdown: 'Use SQLite',
      projectId: 'p1',
    });
  });

  it('acknowledges a plan submission without asking its model', async () => {
    const generate = vi.fn();
    (ceo as any).mastraAgent = { generate };
    await ceo.runTurn({
      id: 'turn',
      task: stored({ id: 'plan', subject: 'Submit Plan' }),
      mail: [],
      questions: {},
    });
    expect(generate).not.toHaveBeenCalled();
  });

  it('refuses a message type it does not know, for good, and only that one', async () => {
    const generate = vi.fn().mockResolvedValue({ text: 'Use SQLite' });
    (ceo as any).mastraAgent = { generate };
    const result = await ceo.runTurn({
      id: 'turn',
      task: stored({
        id: 'odd',
        metadata: { internal: true, type: 'SOMETHING_ELSE', payload: {} },
      }),
      mail: [stored({ id: 'note', intent: 'inform', lane: 'mail' })],
      questions: {},
    });
    expect(result.failed).toEqual([
      {
        id: 'odd',
        error: 'CEO cannot handle message type SOMETHING_ELSE',
        permanent: true,
        cause: 'agent',
      },
    ]);
  });

  it('fails only the message whose handler failed', async () => {
    const generate = vi
      .fn()
      .mockRejectedValueOnce(new Error('model down'))
      .mockResolvedValue({ text: 'Use SQLite' });
    (ceo as any).mastraAgent = { generate };
    const result = await ceo.runTurn({
      id: 'turn',
      task: stored({ id: 'q1' }),
      mail: [stored({ id: 'note', intent: 'inform', lane: 'mail' })],
      questions: {},
    });
    expect(result.failed).toEqual([
      { id: 'q1', error: 'model down', permanent: false, cause: 'agent' },
    ]);
  });
});

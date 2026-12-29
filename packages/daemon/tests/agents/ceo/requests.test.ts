import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { CEOWorker } from '../../../src/agents/ceo/agent';
import type { Office } from '../../../src/agents/office';
import type {
  Message,
  StoredMessage,
} from '@svanschooten/ai-office-core/message';
import {
  createTestCEO,
  createTestOffice,
} from '../../../../../tests/helpers/office';
import {
  fakeBackend,
  type FakeReply,
} from '../../../../../tests/helpers/fake-backend';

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

  it('asks again when its answer is empty', async () => {
    const generate = vi
      .fn()
      .mockResolvedValueOnce({ text: '  ' })
      .mockResolvedValue({ text: 'Use SQLite' });
    (ceo as any).mastraAgent = { generate };

    await ceo.runTurn({
      id: 'turn',
      task: stored({ id: 'q1' }),
      mail: [],
      questions: {},
    });
    await vi.waitFor(() => expect(received).toHaveLength(1));

    expect(generate).toHaveBeenCalledTimes(2);
    expect(String(generate.mock.calls[1]![0][0])).toContain(
      'Your previous answer was not usable: it was empty'
    );
    expect(received[0]!.markdown).toBe('Use SQLite');
  });

  it('never sends an empty answer, also when the model gives no other', async () => {
    const generate = vi.fn().mockResolvedValue({ text: '' });
    (ceo as any).mastraAgent = { generate };

    const result = await ceo.runTurn({
      id: 'turn',
      task: stored({ id: 'q1' }),
      mail: [],
      questions: {},
    });
    await vi.waitFor(() => expect(received).toHaveLength(1));

    expect(result.failed ?? []).toEqual([]);
    expect(received[0]).toMatchObject({
      replyTo: 'q1',
      markdown: expect.stringContaining('The CEO could not answer this'),
    });
  });

  /** Ask the CEO, on a live backend of this type; its replies in turn. */
  const askLive = async (type: string, ...replies: FakeReply[]) => {
    const backend = await fakeBackend();
    backend.reply = () =>
      replies[Math.min(backend.requests.length, replies.length) - 1]!;
    const live = createTestCEO(office, {
      models: (id, model) => ({ ...backend.models(id, model), type }),
    });
    try {
      await live.start();
      await live.runTurn({
        id: 'turn',
        task: stored({ id: 'q1' }),
        mail: [],
        questions: {},
      });
      await vi.waitFor(() => expect(received).toHaveLength(1));
      return backend.requests;
    } finally {
      await live.stop();
      await backend.close();
    }
  };
  const send = (message: unknown): FakeReply => ({
    text: '',
    tool: { name: 'send_reply', arguments: { message } },
  });

  // Without a tool, a small local model reasoned until it was cut off
  it.each(['openai-compatible', 'ollama'])(
    'has a local model reply with a tool, in one call (%s)',
    async type => {
      const requests = await askLive(type, send('Use SQLite'));

      expect(requests).toHaveLength(1);
      expect(requests[0]!.tools).toEqual(['send_reply']);
      expect(received[0]!.markdown).toBe('Use SQLite');
    }
  );

  it('offers no tools on OpenAI', async () => {
    const requests = await askLive('openai', { text: 'Use SQLite' });

    expect(requests).toHaveLength(1);
    expect(requests[0]!.tools).toEqual([]);
    expect(received[0]!.markdown).toBe('Use SQLite');
  });

  it('takes a reply a local model writes as text', async () => {
    const requests = await askLive('openai-compatible', { text: 'Use SQLite' });

    expect(requests).toHaveLength(1);
    expect(received[0]!.markdown).toBe('Use SQLite');
  });

  it('takes the end of the call out of the reply', async () => {
    await askLive(
      'openai-compatible',
      send('Use SQLite</parameter>\n</function>\n</tool_call>')
    );

    expect(received[0]!.markdown).toBe('Use SQLite');
  });

  it('lets the model correct an empty call', async () => {
    const requests = await askLive(
      'openai-compatible',
      send(''),
      send('Use SQLite')
    );

    expect(requests).toHaveLength(2);
    expect(received[0]!.markdown).toBe('Use SQLite');
  });

  // Each was sent to the asker as the answer
  it.each<[string, FakeReply]>([
    [
      'a call written as text',
      {
        text: '<tool_call>\n<function=send_reply>\n<parameter=message>\nUse SQLite\n</parameter>\n</function>\n</tool_call>',
      },
    ],
    [
      'a call written as text and cut off',
      { text: '<tool_call>\n<function=send_reply>\n<parameter=message>\nUse' },
    ],
    [
      'what it says beside a call that is refused',
      {
        text: 'Let me send the reply.',
        tool: { name: 'send_reply', arguments: { text: 'Use SQLite' } },
      },
    ],
  ])('does not take %s for the reply', async (_what, wrong) => {
    const requests = await askLive(
      'openai-compatible',
      wrong,
      send('Use SQLite')
    );

    expect(requests).toHaveLength(2);
    expect(received[0]!.markdown).toBe('Use SQLite');
  });

  it('says so when it never gets the call right', async () => {
    await askLive('openai-compatible', {
      text: 'Let me send the reply.',
      tool: { name: 'send_reply', arguments: { text: 'Use SQLite' } },
    });

    expect(received[0]!.markdown).toContain('The CEO could not answer this.');
  });

  it('asks a model that takes no tools for text instead', async () => {
    const requests = await askLive(
      'ollama',
      { status: 400, error: 'library/gemma3:4b does not support tools' },
      { text: 'Use SQLite' }
    );

    expect(requests.map(r => r.tools)).toEqual([['send_reply'], []]);
    expect(received[0]!.markdown).toBe('Use SQLite');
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

  it.each(['Which port?', 'Question', 'Submit Plan', 'Re: Which port?'])(
    'answers the user, also in a conversation about "%s"',
    async subject => {
      const generate = vi.fn().mockResolvedValue({ text: 'It goes well' });
      (ceo as any).mastraAgent = { generate };
      const answers: Message[] = [];
      office.getMessageBus().register('user', async m => {
        answers.push(m);
      });
      const asked = stored({
        id: `u-${subject}`,
        from: 'user',
        subject,
        threadId: 'talk',
      });
      // It is the CEO's to answer, and doesn't wait in the user's inbox
      expect(ceo.accepts(asked)).toBe(true);
      await ceo.runTurn({ id: 'turn', task: asked, mail: [], questions: {} });
      await vi.waitFor(() => expect(answers).toHaveLength(1));

      expect(answers[0]).toMatchObject({
        to: 'user',
        intent: 'response',
        subject: `Re: ${subject.replace('Re: ', '')}`,
        replyTo: asked.id,
        threadId: 'talk',
        markdown: 'It goes well',
      });
      const prompt = String(generate.mock.calls[0]![0][0]);
      expect(prompt).toContain('The user asks you');
      expect(prompt).not.toContain('ask_user');
    }
  );

  it("leaves a worker's question to the user", () => {
    expect(ceo.accepts(stored({ id: 'q', subject: 'Question' }))).toBe(false);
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

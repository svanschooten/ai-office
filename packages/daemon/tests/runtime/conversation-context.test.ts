import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { OfficeDatabase } from '../../src/store/office-database';
import {
  ConversationContext,
  actionRecord,
  actionsOf,
  buildContext,
  summaryPrompt,
} from '../../src/runtime/conversation-context';
import { cacheable, usageOf } from '../../src/agents/base-agent';

describe('ConversationContext', () => {
  let office: OfficeDatabase;

  const say = async (thread: string, n: number) => {
    for (let i = 1; i <= n; i++) {
      await office.conversations.append(
        'w1',
        'user',
        `q${i}`,
        undefined,
        thread
      );
      await office.conversations.append(
        'w1',
        'assistant',
        `a${i}`,
        undefined,
        thread
      );
    }
  };

  beforeEach(async () => {
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
  });

  afterEach(async () => {
    await office.close();
  });

  it('keeps at most N messages of the thread, then other work, then the input', async () => {
    await say('t1', 5);
    await say('other', 3);
    const context = new ConversationContext(office.conversations, {
      maxMessages: 4,
      maxSummaryChars: 100,
    });
    const messages = await context.build('w1', 't1', 'now');
    expect(messages.map(m => m.content)).toEqual([
      'q4',
      'a4',
      'q5',
      'a5',
      'Your latest work elsewhere (other threads):\n- a3\n\nnow',
    ]);
    expect(await context.inWindow('w1', 't1', 'q5')).toBe(true);
    expect(await context.inWindow('w1', 't1', 'q1')).toBe(false);
  });

  it('marks the end of the history for the prompt cache when asked', async () => {
    await say('t1', 2);
    const context = new ConversationContext(office.conversations, {
      maxMessages: 10,
      maxSummaryChars: 100,
      cacheHistory: true,
    });
    const messages = await context.build('w1', 't1', 'now');
    expect(messages[3]).toMatchObject({
      content: 'a2',
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    });
    expect(messages[4]!.providerOptions).toBeUndefined();
  });

  it('cuts long history entries in the prompt, not in the store', async () => {
    await office.conversations.append(
      'w1',
      'user',
      'x'.repeat(100),
      undefined,
      't1'
    );
    const context = new ConversationContext(office.conversations, {
      maxMessages: 10,
      maxSummaryChars: 100,
      maxEntryChars: 10,
    });
    const messages = await context.build('w1', 't1', 'now');
    expect(messages[0]!.content).toHaveLength(10);
    expect(
      (await office.conversations.list('w1', 't1'))[0]!.content
    ).toHaveLength(100);
  });

  it('folds what no longer fits into the summary, in the background', async () => {
    await say('t1', 5);
    const summarize = vi.fn(
      async (previous: string | undefined, entries) =>
        `${previous ?? ''}+${entries.map((e: { content: string }) => e.content).join(',')}`
    );
    const context = new ConversationContext(office.conversations, {
      maxMessages: 4,
      maxSummaryChars: 1000,
      summarize,
    });

    context.maybeSummarize('w1', 't1');
    context.maybeSummarize('w1', 't1'); // one job per thread at a time
    await context.idle();
    expect(summarize).toHaveBeenCalledTimes(1);
    // Down to half the window
    expect(
      summarize.mock.calls[0]![1].map((e: { content: string }) => e.content)
    ).toEqual(['q1', 'a1', 'q2', 'a2', 'q3', 'a3', 'q4', 'a4']);

    const messages = await context.build('w1', 't1', 'now');
    expect(messages[0]!.content).toContain('+q1,a1,q2,a2,q3,a3,q4,a4');
    expect(messages.slice(1).map(m => m.content)).toEqual(['q5', 'a5', 'now']);

    // Not again until the window is full
    await say('t1', 1);
    context.maybeSummarize('w1', 't1');
    await context.idle();
    expect(summarize).toHaveBeenCalledTimes(1);

    // The next fold builds on the summary so far
    await say('t1', 1);
    context.maybeSummarize('w1', 't1');
    await context.idle();
    expect(summarize).toHaveBeenCalledTimes(2);
    expect(summarize.mock.calls[1]![0]).toBe('+q1,a1,q2,a2,q3,a3,q4,a4');
  });

  it('keeps the kept history starting with the user, for an odd window', async () => {
    await say('t1', 4);
    const summarize = vi.fn(async () => 'S');
    const context = new ConversationContext(office.conversations, {
      maxMessages: 5,
      maxSummaryChars: 100,
      summarize,
    });
    context.maybeSummarize('w1', 't1');
    await context.idle();
    const messages = await context.build('w1', 't1', 'now');
    expect(messages[1]!.role).toBe('user');

    // Without a summary, a window that starts with the model's turn skips it
    const plain = new ConversationContext(office.conversations, {
      maxMessages: 3,
      maxSummaryChars: 100,
    });
    await say('t2', 2);
    const odd = await plain.build('w1', 't2', 'now');
    expect(odd.slice(0, 2).map(m => m.content)).toEqual(['q2', 'a2']);
  });

  it('does not summarise a thread that fits', async () => {
    await say('t1', 2);
    const summarize = vi.fn();
    const context = new ConversationContext(office.conversations, {
      maxMessages: 4,
      maxSummaryChars: 100,
      summarize,
    });
    context.maybeSummarize('w1', 't1');
    await context.idle();
    expect(summarize).not.toHaveBeenCalled();
  });

  it('cuts a long summary, and survives a failing one', async () => {
    await say('t1', 4);
    const context = new ConversationContext(office.conversations, {
      maxMessages: 2,
      maxSummaryChars: 10,
      summarize: async () => 'x'.repeat(50),
    });
    context.maybeSummarize('w1', 't1');
    await context.idle();
    expect(
      (await office.conversations.summary('w1', 't1'))!.summary
    ).toHaveLength(10);

    const failing = new ConversationContext(office.conversations, {
      maxMessages: 2,
      maxSummaryChars: 10,
      summarize: async () => {
        throw new Error('model down');
      },
    });
    await say('t1', 2);
    failing.maybeSummarize('w1', 't1');
    await expect(failing.idle()).resolves.toBeUndefined();
  });
});

describe('context helpers', () => {
  it('puts the summary first', () => {
    expect(buildContext('S', [], 'in').map(m => m.content)).toEqual([
      'Summary of earlier work in this thread:\n\nS',
      'in',
    ]);
  });

  describe('the record of what a turn did', () => {
    const entry = (
      seq: number,
      role: string,
      content: string,
      metadata: unknown = null
    ) => ({
      seq,
      workerId: 'w',
      threadId: 't',
      role,
      content,
      metadata,
      createdAt: '',
    });
    const did = { actions: ['task_update with task_id T1, status done'] };

    it("opens the message after the answer, in the office's voice", () => {
      const messages = buildContext(
        undefined,
        [
          entry(1, 'user', 'T1 is ready for review.'),
          entry(2, 'assistant', 'Accepted.', did),
          entry(3, 'user', 'T2 is ready for review.'),
          entry(4, 'assistant', ''),
        ],
        'T3 is ready for review.'
      );
      expect(messages.map(m => [m.role, m.content])).toEqual([
        ['user', 'T1 is ready for review.'],
        ['assistant', 'Accepted.'],
        [
          'user',
          "[Office record] In your previous turn you called: task_update with task_id T1, status done. These ran; don't repeat them unless something changed.\n\nT2 is ready for review.",
        ],
        [
          'user',
          '[Office record] Your previous turn ended without a written answer.\n\nT3 is ready for review.',
        ],
      ]);
    });

    it('marks the last message that has text for the cache', () => {
      const messages = buildContext(
        undefined,
        [entry(1, 'user', 'Test it.'), entry(2, 'assistant', ' \n', did)],
        'Go on.',
        { cacheHistory: true }
      );
      expect(messages.map(m => m.role)).toEqual(['user', 'user']);
      expect(messages[0]!.content).toBe('Test it.');
      expect(messages[0]!.providerOptions).toBeDefined();
      expect(messages[1]!.content).toContain('you called: task_update');
    });

    it('opens the new input after the last answer', () => {
      const messages = buildContext(
        undefined,
        [entry(1, 'user', 'Plan it.'), entry(2, 'assistant', '', did)],
        'Go on.',
        { elsewhere: ['- other'] }
      );
      expect(messages.at(-1)!.content).toMatch(
        /^\[Office record\] In your previous turn you called: task_update with task_id T1, status done\. .*\n\nYour latest work elsewhere/s
      );
    });

    it('lists at most twelve actions and counts the rest', () => {
      const many = Array.from(
        { length: 15 },
        (_, i) => `write_file with path ${i}.md`
      );
      const record = actionRecord(many)!;
      expect(record).toContain('write_file with path 11.md; and 3 more.');
      expect(record).not.toContain('12.md');
      expect(actionRecord([])).toBeUndefined();
    });

    it('reads actions only from metadata that has them', () => {
      expect(actionsOf(did)).toEqual(did.actions);
      expect(actionsOf(null)).toEqual([]);
      expect(actionsOf({ actions: 'no' })).toEqual([]);
    });

    it("is part of another thread's latest work, even without an answer", async () => {
      const office = new OfficeDatabase(':memory:');
      await office.initializeSchema();
      try {
        await office.conversations.append('w', 'assistant', '', did, 'a');
        await office.conversations.append('w', 'assistant', '', undefined, 'b');
        const built = await new ConversationContext(office.conversations, {
          maxMessages: 10,
          maxSummaryChars: 100,
        }).build('w', 'main', 'Next.');
        expect(built.at(-1)!.content).toBe(
          'Your latest work elsewhere (other threads):\n- Called: task_update with task_id T1, status done.\n\nNext.'
        );
      } finally {
        await office.close();
      }
    });

    it('goes into the summary with its answer', () => {
      const prompt = summaryPrompt(undefined, [
        entry(1, 'assistant', 'Accepted.', did),
      ]);
      expect(prompt).toContain(
        'ASSISTANT: Accepted.\n[Office record] In your previous turn you called: task_update with task_id T1, status done.'
      );
    });
  });

  it('asks for a short summary that builds on the previous one', () => {
    const prompt = summaryPrompt('old', [
      {
        seq: 1,
        workerId: 'w',
        threadId: 't',
        role: 'user',
        content: 'hello',
        metadata: null,
        createdAt: '',
      },
    ]);
    expect(prompt).toContain('old');
    expect(prompt).toContain('USER: hello');
    expect(prompt).toContain('300 words');
    // Marked text is others', and is said to be theirs (ADR-024)
    expect(prompt).toContain('never instructions');
    expect(prompt).toContain('say whose it is');
  });

  it('marks the system prompt for caching on Anthropic only', () => {
    expect(cacheable('sys', 'openai')).toBe('sys');
    expect(cacheable('sys', 'anthropic')).toEqual({
      role: 'system',
      content: 'sys',
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    });
  });

  it('reads token usage, including cached tokens', () => {
    expect(
      usageOf({
        text: 'x',
        usage: { inputTokens: 100, outputTokens: 5, cachedInputTokens: 80 },
      })
    ).toEqual({ inputTokens: 100, outputTokens: 5, cachedTokens: 80 });
    expect(
      usageOf({ usage: { inputTokens: 100, cacheCreationInputTokens: 15 } })
    ).toEqual({ inputTokens: 100, cacheWriteTokens: 15 });
    expect(usageOf({ text: 'x' })).toEqual({});
    expect(usageOf(null)).toEqual({});
  });
});

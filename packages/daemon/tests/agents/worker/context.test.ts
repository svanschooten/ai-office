import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import {
  DefaultMessageBus,
  MessageBus,
} from '@svanschooten/ai-office-core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { stubModels, workerDeps } from '../../../../../tests/helpers/office';
import { TextRules } from '../../../src/runtime/text-rules';
import { BackendLimiters } from '../../../src/runtime/backend-limiter';
import { Scheduler } from '../../../src/runtime/scheduler';
import {
  fakeBackend,
  type FakeBackend,
  type FakeReply,
} from '../../../../../tests/helpers/fake-backend';
import { createMessagingTools } from '../../../src/agents/worker/messaging-tools';
/** One of a worker's messaging tools, built as the worker builds it. */
const messagingTool = (
  worker: unknown,
  id: keyof ReturnType<typeof createMessagingTools>
): any => createMessagingTools((worker as any).messagingContext())[id]();

describe('worker prompt context', () => {
  let office: OfficeDatabase;
  let bus: MessageBus;
  let root: string;
  let worker: WorkerInstance;

  const hire = async (extra = {}) => {
    worker = new WorkerInstance(
      {
        id: 'w1',
        name: 'Ada Lovelace',
        position: 'coder',
        root_directory: root,
        backend: 'ollama',
        model: 'big',
        current_project: 'p1',
      } as any,
      {
        id: 'coder',
        title: 'Coder',
        description: 'Writes code',
        system_prompt: 'You are a coder.',
        limits: { max_context_messages: 6 },
      } as any,
      new WorkerStore(office, 'w1'),
      workerDeps(bus, extra)
    );
    await worker.initialize();
    return worker;
  };

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-context-'));
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    bus = new DefaultMessageBus();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await worker.terminate().catch(() => undefined);
    await office.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('keeps the prompt size flat over a long project (turn 100 vs turn 10)', async () => {
    await hire();
    const sizes: number[] = [];
    vi.spyOn(worker as any, 'generate').mockImplementation((async (
      messages: { content: string }[]
    ) => {
      sizes.push(messages.reduce((n, m) => n + m.content.length, 0));
      return { text: 'Done with this step.' };
    }) as any);
    const summarize = vi
      .spyOn((worker as any).summarizer, 'summarize')
      .mockResolvedValue('Summary: steps so far are done.');

    // As the CEO sends work: each task its own message thread, one project
    for (let i = 1; i <= 100; i++) {
      const id = `step-${String(i).padStart(3, '0')}`;
      await bus.publish({
        id,
        from: 'ceo',
        to: 'worker:w1',
        intent: 'delegate',
        subject: 'step',
        markdown: `Do step ${String(i).padStart(3, '0')} of the project.`,
        projectId: 'p1',
        createdAt: new Date().toISOString(),
      });
      await vi.waitFor(async () =>
        expect((await office.messages.get(id))?.status).toBe('completed')
      );
      await worker.waitForSummaries();
    }

    expect(sizes).toHaveLength(100);
    // Between summaries the history grows from N/2 to N messages and is
    // then folded: compare the peaks of a cycle early and late
    const peak = (from: number, to: number) =>
      Math.max(...sizes.slice(from - 1, to));
    const ratio = peak(91, 100) / peak(5, 14);
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
    // A summary every other turn (N = 6), not every turn
    expect(summarize.mock.calls.length).toBeLessThanOrEqual(50);
    // The whole project conversation is stored, the prompt is not
    const stored = await office.conversations.list('w1', 'project:p1');
    expect(stored).toHaveLength(200);
  }, 30_000);

  it('keeps tasks and mail of a project in one conversation', async () => {
    await hire();
    const prompts: { content: string }[][] = [];
    vi.spyOn(worker as any, 'generate').mockImplementation((async (
      messages: { content: string }[]
    ) => {
      prompts.push(messages);
      return { text: `reply ${prompts.length}` };
    }) as any);

    await bus.publish({
      id: 'plan',
      from: 'ceo',
      to: 'worker:w1',
      intent: 'delegate',
      subject: 'project',
      markdown: 'Write the plan for p1.',
      projectId: 'p1',
      createdAt: new Date().toISOString(),
    });
    await vi.waitFor(async () =>
      expect((await office.messages.get('plan'))?.status).toBe('completed')
    );
    await bus.publish({
      id: 'input',
      from: 'worker:w2',
      to: 'worker:w1',
      intent: 'inform',
      subject: 'Note',
      markdown: 'My part: tests first.',
      projectId: 'p1',
      createdAt: new Date().toISOString(),
    });
    await vi.waitFor(async () =>
      expect((await office.messages.get('input'))?.status).toBe('completed')
    );

    // The teammate's note comes with the plan task in the history
    const second = prompts[1]!.map(m => m.content).join('\n');
    expect(second).toContain('Write the plan for p1.');
    expect(second).toContain('My part: tests first.');
  });

  it('keeps what a turn did in its history, also when it gave no answer', async () => {
    await hire();
    const prompts: { content: string }[][] = [];
    vi.spyOn(worker as any, 'generate').mockImplementation((async (
      messages: { content: string }[]
    ) => {
      prompts.push(messages);
      if (prompts.length === 1) {
        // The model accepts the task and ends its turn without a word, as a
        // small model does; a lookup is not an action
        const tools = (worker as any).toolWrapperContext();
        tools.succeeded('read_file', { path: 'intervals.js' });
        tools.succeeded('task_update', {
          task_id: 'T1',
          status: 'done',
          note: 'Fine',
        });
      }
      return { text: '' };
    }) as any);

    for (const [id, markdown] of [
      ['review', 'Task T1 is ready for review.'],
      ['next', 'Task T2 is blocked.'],
    ]) {
      await bus.publish({
        id: id!,
        from: 'worker:w2',
        to: 'worker:w1',
        intent: 'delegate',
        subject: id!,
        markdown: markdown!,
        projectId: 'p1',
        createdAt: new Date().toISOString(),
      });
      await vi.waitFor(async () =>
        expect((await office.messages.get(id!))?.status).toBe('completed')
      );
    }

    // The next turn sees the hand-in and, from the office, what was done
    // about it; the model's own answer stays as it was
    const second = prompts[1]!;
    const all = second.map(m => m.content).join('\n');
    expect(all).toContain('Task T1 is ready for review.');
    expect(second.at(-1)!.content).toMatch(
      /^\[Office record\] In your previous turn you called: task_update with task_id T1, status done\./
    );
    expect(all).not.toContain('read_file');
    for (const message of second.filter(m => m.role === 'assistant')) {
      expect(message.content).not.toContain('Office record');
    }
  });

  it("keeps a local worker's summaries off a CEO that isn't", async () => {
    const models = vi.fn(stubModels);
    const textRules = new TextRules({
      project: () => undefined,
      backend: (id: string) => ({
        type: id === 'ollama' ? 'ollama' : 'anthropic',
      }),
      hold: async () => undefined,
    } as never);
    await hire({
      models,
      ceoModel: () => ({ backend: 'cloud', model: 'large' }),
      scheduler: new Scheduler({
        textRules,
        limiters: new BackendLimiters(() => ({}) as never),
      } as never),
    });
    const { Agent } = await import('@mastra/core/agent');
    vi.spyOn(Agent.prototype, 'generate').mockResolvedValue({
      text: 'short',
      steps: [],
    } as any);
    await (worker as any).summarizer.summarize(undefined, []);
    expect(models).toHaveBeenLastCalledWith('ollama', 'big');
  });

  it('records a summary under the summary model', async () => {
    await hire({
      context: { summaryBackend: 'ollama', summaryModel: 'small' },
    });
    const { Agent } = await import('@mastra/core/agent');
    vi.spyOn(Agent.prototype, 'generate').mockResolvedValue({
      text: 'short',
      steps: [],
    } as any);
    const record = vi.spyOn(worker as any, 'record');
    await (worker as any).summarizer.summarize(undefined, []);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'llm.call',
        data: expect.objectContaining({ backend: 'ollama', model: 'small' }),
      })
    );
  });

  it('summarises with the cheaper model when one is configured', async () => {
    const models = vi.fn(stubModels);
    await hire({
      models,
      context: { summaryBackend: 'ollama', summaryModel: 'small' },
    });
    const generate = vi.fn().mockResolvedValue({
      text: 'short summary',
      steps: [],
    });
    const { Agent } = await import('@mastra/core/agent');
    vi.spyOn(Agent.prototype, 'generate').mockImplementation(generate);

    const text = await (worker as any).summarizer.summarize(undefined, [
      {
        seq: 1,
        workerId: 'w1',
        threadId: 't',
        role: 'user',
        content: 'hi',
        metadata: null,
        createdAt: '',
      },
    ]);
    expect(text).toBe('short summary');
    expect(models).toHaveBeenCalledWith('ollama', 'small');
  });

  it('summarises with the key its backend has now', async () => {
    const backend = await fakeBackend();
    const keys = ['Bearer test'];
    let key = 'test';
    await hire({
      models: ((id, model) => {
        const { modelConfig, type } = backend.models(id, model);
        return {
          type,
          modelConfig: { ...(modelConfig as object), apiKey: key },
        };
      }) as typeof stubModels,
      // Another backend than the worker's own
      context: { summaryBackend: 'cloud', summaryModel: 'small' },
    });
    backend.reply = () => ({ text: 'short' });
    const { summarizer } = worker as any;
    await summarizer.summarize(undefined, []);
    key = 'new-key';
    await summarizer.summarize(undefined, []);
    keys.push('Bearer new-key');
    expect([...new Set(backend.requests.map(r => r.key))]).toEqual(keys);
    await backend.close();
  });

  describe('a summary by a live model', () => {
    let backend: FakeBackend;
    const save = (summary: string): FakeReply => ({
      text: '',
      tool: {
        name: 'save_summary',
        arguments: { notes: 'The worker did T2.', summary },
      },
    });
    /** Summarise on a backend of this type; its replies in turn. */
    const summarize = async (type: string, ...replies: FakeReply[]) => {
      backend = await fakeBackend();
      backend.reply = () =>
        replies[Math.min(backend.requests.length, replies.length) - 1]!;
      await hire({
        models: (id: string, model: string) => ({
          ...backend.models(id, model),
          type,
        }),
        scheduler: new Scheduler({
          limiters: new BackendLimiters(() => ({ max_tokens_per_call: 500 })),
        }),
      });
      return (worker as any).summarizer.summarize(
        'T1 is done.',
        []
      ) as Promise<string>;
    };
    afterEach(() => backend.close());

    it.each(['openai-compatible', 'ollama'])(
      'is handed in with a tool by a local one, in one call (%s)',
      async type => {
        expect(await summarize(type, save('T2 is done too.'))).toBe(
          'T2 is done too.'
        );
        expect(backend.requests).toHaveLength(1);
        expect(backend.requests[0]).toMatchObject({
          tools: ['save_summary'],
          maxTokens: 500,
        });
        expect(backend.requests[0]!.messages).toContain('T1 is done.');
      }
    );

    it('is plain text on OpenAI', async () => {
      expect(await summarize('openai', { text: 'T2 is done too.' })).toBe(
        'T2 is done too.'
      );
      expect(backend.requests[0]!.tools).toEqual([]);
    });

    it('is plain text from a model that takes no tools', async () => {
      const text = await summarize(
        'ollama',
        { status: 400, error: 'library/gemma3:4b does not support tools' },
        { text: 'T2 is done too.' }
      );
      expect(text).toBe('T2 is done too.');
      expect(backend.requests.map(r => r.tools)).toEqual([
        ['save_summary'],
        [],
      ]);
    });

    it('is never empty: the worker would forget what it did', async () => {
      await expect(
        summarize('openai-compatible', { text: '' })
      ).rejects.toThrow('the summary was empty');
    });
  });

  it('writes long-term notes to .ai-office/notes/<worker id>.md', async () => {
    await hire();
    const tool = messagingTool(worker, 'write_note');
    const result = await tool.execute({ note: 'The API uses port 8080.' });
    await tool.execute({ note: 'Tests run with vitest.' });

    expect(result.path).toBe(path.join('.ai-office', 'notes', 'w1.md'));
    const notes = fs.readFileSync(path.join(root, result.path), 'utf8');
    expect(notes).toContain('The API uses port 8080.');
    expect(notes).toContain('Tests run with vitest.');
  });

  it('does not follow a link out of the project to write notes', async () => {
    await hire();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-out-'));
    try {
      fs.mkdirSync(path.join(root, '.ai-office'), { recursive: true });
      fs.symlinkSync(outside, path.join(root, '.ai-office', 'notes'));
      const tool = messagingTool(worker, 'write_note');
      await expect(tool.execute({ note: 'x' })).rejects.toThrow(
        'Access denied'
      );
      expect(fs.readdirSync(outside)).toEqual([]);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});

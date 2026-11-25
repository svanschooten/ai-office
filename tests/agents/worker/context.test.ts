import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus, MessageBus } from '../../../src/core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { stubModels, workerDeps } from '../../helpers/office';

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
    await worker.terminate().catch(() => undefined);
    await office.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('keeps the prompt size flat over a long thread (turn 100 vs turn 10)', async () => {
    await hire();
    const sizes: number[] = [];
    vi.spyOn(worker as any, 'generate').mockImplementation((async (
      messages: { content: string }[]
    ) => {
      sizes.push(messages.reduce((n, m) => n + m.content.length, 0));
      return { text: 'Done with this step.' };
    }) as any);
    vi.spyOn(worker as any, 'summarize').mockResolvedValue(
      'Summary: steps so far are done.'
    );

    for (let i = 1; i <= 100; i++) {
      await bus.publish({
        id: `step-${String(i).padStart(3, '0')}`,
        from: 'ceo',
        to: 'worker:w1',
        intent: 'delegate',
        subject: 'step',
        markdown: `Do step ${String(i).padStart(3, '0')} of the project.`,
        threadId: 'project',
        createdAt: new Date().toISOString(),
      });
      await vi.waitFor(async () =>
        expect(
          (await office.messages.get(`step-${String(i).padStart(3, '0')}`))
            ?.status
        ).toBe('completed')
      );
      await worker.waitForSummaries();
    }

    expect(sizes).toHaveLength(100);
    const ratio = sizes[99]! / sizes[9]!;
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
    // The whole thread is stored, the prompt is not
    const stored = await office.conversations.list('w1', 'project');
    expect(stored).toHaveLength(200);
  }, 30_000);

  it('summarises with the cheaper model when one is configured', async () => {
    const models = vi.fn(stubModels);
    await hire({
      models,
      context: { summaryBackend: 'ollama', summaryModel: 'small' },
    });
    const generate = vi.fn().mockResolvedValue({ text: 'short summary' });
    const { Agent } = await import('@mastra/core/agent');
    vi.spyOn(Agent.prototype, 'generate').mockImplementation(generate);

    const text = await (worker as any).summarize(undefined, [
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

  it('writes long-term notes to .ai-office/notes/<worker>.md', async () => {
    await hire();
    const tool = (worker as any).createWriteNoteTool();
    const result = await tool.execute({ note: 'The API uses port 8080.' });
    await tool.execute({ note: 'Tests run with vitest.' });

    expect(result.path).toBe(
      path.join('.ai-office', 'notes', 'ada-lovelace.md')
    );
    const notes = fs.readFileSync(path.join(root, result.path), 'utf8');
    expect(notes).toContain('The API uses port 8080.');
    expect(notes).toContain('Tests run with vitest.');
  });
});

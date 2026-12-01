import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus } from '../../../src/core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { Scheduler } from '../../../src/runtime/scheduler';
import { CLEARED } from '../../../src/agents/lookup-filter';
import { workerDeps } from '../../helpers/office';
import { eventually } from '../../helpers/eventually';
import {
  fakeBackend,
  FakeBackend,
  FakeReply,
} from '../../helpers/fake-backend';

/** What a small model keeps in its prompt from step to step. */
describe("a worker's prompt", () => {
  let office: OfficeDatabase;
  let scheduler: Scheduler;
  let backend: FakeBackend;
  let worker: WorkerInstance;

  afterEach(async () => {
    await worker.terminate();
    scheduler.close();
    await office.close();
    await backend.close();
  });

  /** A worker that answers with `replies`, in turn, then with text. */
  const start = async (replies: FakeReply[], tools: string[], root = '.') => {
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    backend = await fakeBackend();
    backend.reply = () => replies.shift() ?? { text: 'Done.' };
    scheduler = new Scheduler();
    const bus = new DefaultMessageBus();
    worker = new WorkerInstance(
      {
        id: 'w1',
        name: 'Ada',
        position: 'coder',
        root_directory: root,
        backend: 'local',
        model: 'small',
      } as any,
      {
        id: 'coder',
        system_prompt: 'You code.',
        tools: { allowed: tools },
      } as any,
      new WorkerStore(office, 'w1'),
      workerDeps(bus, { scheduler, models: backend.models })
    );
    await worker.initialize();
    return bus;
  };

  const sent = (n: number) => backend.requests[n]!.messages;

  it('clears the results of older lookups, keeping the last two', async () => {
    const look = {
      text: '',
      tool: { name: 'read_file', arguments: { path: 'CHANGELOG.md' } },
    };
    const bus = await start([look, look, look], ['read_file']);
    await bus.publish({
      id: 'm1',
      from: 'ceo',
      to: 'worker:w1',
      intent: 'delegate',
      subject: 'Look',
      markdown: 'Look around.',
      createdAt: new Date().toISOString(),
    });
    await eventually(() => expect(backend.requests).toHaveLength(4));
    expect(sent(2)).not.toContain(CLEARED);
    // The call stays in view; only its result is cleared
    expect(sent(3)).toContain('call-1');
    expect(sent(3).split(CLEARED)).toHaveLength(2);
    expect(sent(3)).toContain('call-2');
    expect(sent(3)).toContain('call-3');
  });

  it('names mail by a short id, and takes it back mistyped', async () => {
    const id = '7bd2f35f-3074-4834-905c-115a096a63ea';
    const bus = await start(
      [
        {
          text: '',
          tool: {
            name: 'mark_handled',
            // As a small model copied it: the tail is off
            arguments: { messageIds: ['7bd2f35f-3074-4834-905c-11a096a63ea'] },
          },
        },
      ],
      []
    );
    await bus.publish({
      id,
      from: 'worker:w2',
      to: 'worker:w1',
      intent: 'inform',
      lane: 'mail',
      subject: 'News',
      markdown: 'The build is green.',
      createdAt: new Date().toISOString(),
    });
    await eventually(() => expect(backend.requests).toHaveLength(2));
    expect(sent(0)).toContain('Message ID: 7bd2f35f\\n');
    expect(sent(0)).not.toContain(id);
    // The guidance is in the system prompt, not repeated with each digest
    expect(sent(0)).toContain('How you work');
    expect(sent(1)).toContain('\\"handled\\":[\\"7bd2f35f\\"]');
    await eventually(async () =>
      expect((await office.messages.get(id))?.status).toBe('completed')
    );
  });
  it("answers the turn's message when an older one shares its short id", async () => {
    const id = '7bd2f35f-3074-4834-905c-115a096a63ea';
    const bus = await start(
      [
        {
          text: '',
          tool: {
            name: 'respond',
            arguments: { messageId: '7bd2f35f', response: 'Thanks, noted.' },
          },
        },
      ],
      []
    );
    await office.messages.insert({
      id: '7bd2f35f-0000-4000-8000-000000000000',
      from: 'worker:w3',
      to: 'worker:w1',
      intent: 'inform',
      lane: 'mail',
      subject: 'Old',
      markdown: 'Long ago.',
      createdAt: new Date(0).toISOString(),
    });
    await office.messages.setStatus(
      '7bd2f35f-0000-4000-8000-000000000000',
      'completed'
    );
    await bus.publish({
      id,
      from: 'worker:w2',
      to: 'worker:w1',
      intent: 'inform',
      lane: 'mail',
      subject: 'Question',
      markdown: 'Is the build green?',
      createdAt: new Date().toISOString(),
    });
    await eventually(() => expect(backend.requests).toHaveLength(2));
    expect(sent(1)).toContain('Response sent successfully');
  });

  it('takes write_file away once a rewrite was refused', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-trim-'));
    const write = {
      text: '',
      tool: {
        name: 'write_file',
        arguments: { path: 'haiku.md', content: 'An office hums.' },
      },
    };
    try {
      const bus = await start(
        [write, write, write, write],
        ['read_file', 'write_file'],
        root
      );
      await bus.publish({
        id: 'm1',
        from: 'ceo',
        to: 'worker:w1',
        intent: 'delegate',
        subject: 'Write',
        markdown: 'Write a haiku.',
        createdAt: new Date().toISOString(),
      });
      await eventually(() => expect(backend.requests).toHaveLength(5));
      // Three writes went through, the fourth was refused
      expect(backend.requests[3]!.tools).toContain('write_file');
      expect(sent(4)).toContain('You already wrote haiku.md 3 times');
      expect(backend.requests[4]!.tools).not.toContain('write_file');
      expect(backend.requests[4]!.tools).toContain('read_file');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

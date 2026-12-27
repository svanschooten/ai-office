import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { Scheduler } from '../../../src/runtime/scheduler';
import { CLEARED } from '../../../src/agents/lookup-filter';
import { workerDeps } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  fakeAnthropic,
  FakeAnthropic,
} from '../../../../../tests/helpers/fake-anthropic';

/**
 * Anthropic's models tie each thinking block to all that was sent before it,
 * so within a turn the office may only add to a prompt.
 */
describe("a turn on Anthropic's models", () => {
  let office: OfficeDatabase;
  let scheduler: Scheduler;
  let backend: FakeAnthropic;
  let worker: WorkerInstance;
  let bus: DefaultMessageBus;
  let root: string;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-thinking-'));
    fs.writeFileSync(path.join(root, 'long.md'), 'An office hums. '.repeat(99));
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    backend = await fakeAnthropic();
    vi.stubEnv('ANTHROPIC_BASE_URL', backend.url);
    scheduler = new Scheduler();
    bus = new DefaultMessageBus();
    worker = new WorkerInstance(
      {
        id: 'w1',
        name: 'Ada',
        position: 'researcher',
        root_directory: root,
        backend: 'anthropic',
        model: 'claude-haiku-5-5',
      } as any,
      {
        id: 'researcher',
        system_prompt: 'You look things up.',
        tools: { allowed: ['read_file', 'write_file'] },
      } as any,
      new WorkerStore(office, 'w1'),
      workerDeps(bus, { scheduler, models: backend.models })
    );
    await worker.initialize();
  });

  afterEach(async () => {
    await worker.terminate();
    scheduler.close();
    await office.close();
    await backend.close();
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const read = { name: 'read_file', input: { path: 'long.md' } };
  const write = (file: string) => ({
    name: 'write_file',
    input: { path: file, content: 'An office hums.' },
  });

  const run = async (calls: FakeAnthropic['calls']) => {
    const steps = calls.length + 1;
    backend.calls = [...calls];
    await bus.publish({
      id: 'm1',
      threadId: 'look',
      from: 'ceo',
      to: 'worker:w1',
      intent: 'delegate',
      subject: 'Look',
      markdown: 'Look around.',
      createdAt: new Date().toISOString(),
    });
    await eventually(() =>
      expect(
        backend.refused.length > 0 || backend.requests.length === steps
      ).toBe(true)
    );
    expect(backend.refused).toEqual([]);
    // Otherwise there was nothing to refuse
    expect(JSON.stringify(backend.requests.at(-1)!.messages)).toContain(
      '"thinking"'
    );
  };

  it('keeps the results of old lookups, and has the API clear them', async () => {
    await run([read, read, read, read]);
    const last = backend.requests.at(-1)!;
    expect(JSON.stringify(last.messages)).not.toContain(CLEARED);
    const edit = last.context_management?.edits[0];
    expect(edit).toMatchObject({ type: 'clear_tool_uses_20250919' });
    // What the agent changed stays in view
    expect(edit!['exclude_tools']).toContain('write_file');
    expect(edit!['exclude_tools']).not.toContain('read_file');
  });

  it('shows an image, and sends it the same way at each step', async () => {
    const lobby = path.join(
      __dirname,
      '../../../../../design/building/lobby.png'
    );
    fs.copyFileSync(lobby, path.join(root, 'lobby.png'));
    await run([
      { name: 'read_file', input: { path: 'lobby.png' } },
      write('a.md'),
      read,
    ]);
    const results = (n: number) =>
      backend.requests[n]!.messages.flatMap(m =>
        typeof m.content === 'string' ? [] : m.content
      ).filter(b => b.type === 'tool_result');
    const [shown] = results(1);
    expect(shown!['content']).toEqual([
      {
        type: 'text',
        text: expect.stringMatching(
          /^<external id="\w+" source="file" ref="lobby.png">Image lobby\.png: image\/png, 1400 x 820 pixels/
        ),
      },
      {
        type: 'image',
        source: {
          type: 'base64',
          media_type: 'image/png',
          data: fs.readFileSync(lobby).toString('base64'),
        },
      },
    ]);
    expect(results(3)[0]!['content']).toEqual(shown!['content']);
    // The worker's own memory holds no picture
    const entries = await office.conversations.list('w1', 'look');
    expect(JSON.stringify(entries).length).toBeLessThan(5000);
  });

  it('offers the same tools after a refused rewrite, and refuses the write', async () => {
    const a = write('a.md');
    const append = {
      name: 'write_file',
      input: { path: 'c.md', content: 'More.', mode: 'append' },
    };
    await run([a, a, a, a, a, write('b.md'), append]);
    for (const request of backend.requests) {
      expect(request.tools!.map(t => t.name)).toContain('write_file');
    }
    expect(fs.existsSync(path.join(root, 'b.md'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'c.md'))).toBe(false);
  });

  it('offers the same tools when its backend changes during the turn', async () => {
    const a = write('a.md');
    backend.onRequest = async n => {
      // From now on over OpenAI's API, as with a `url` of its own
      if (n === 2) {
        backend.moved = true;
        worker.refreshModel();
      }
    };
    await run([a, a, a, a, a]);
    for (const request of backend.requests) {
      expect(request.tools!.map(t => t.name)).toContain('write_file');
    }
  });

  it('goes on after a turn that ended without a word', async () => {
    backend.answer = '';
    await run([read]);
    await eventually(async () => expect(await worker.getStatus()).toBe('idle'));
    const before = backend.requests.length;
    await bus.publish({
      id: 'm2',
      threadId: 'look',
      from: 'ceo',
      to: 'worker:w1',
      intent: 'delegate',
      subject: 'Again',
      markdown: 'Look again.',
      createdAt: new Date().toISOString(),
    });
    await eventually(() =>
      expect(backend.requests.length).toBeGreaterThan(before)
    );
    expect(backend.refused).toEqual([]);
    const sent = JSON.stringify(backend.requests.at(-1)!.messages);
    expect(sent).toContain('Look again.');
    expect(sent).toContain('ended without a written answer');
  });

  it('only adds an urgent message that arrives during the turn', async () => {
    backend.onRequest = async n => {
      if (n !== 1) return;
      await bus.publish({
        id: 'm2',
        from: 'user',
        to: 'worker:w1',
        intent: 'inform',
        lane: 'mail',
        subject: 'Port',
        markdown: 'Use port 8080.',
        priority: 100,
        createdAt: new Date().toISOString(),
      });
      await eventually(async () =>
        expect(await office.messages.get('m2')).toBeDefined()
      );
    };
    await run([read, read, read, read]);
    expect(JSON.stringify(backend.requests[1]!.messages)).toContain(
      'Use port 8080.'
    );
  });
});

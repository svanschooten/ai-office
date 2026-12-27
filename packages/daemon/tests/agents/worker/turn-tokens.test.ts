import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { Scheduler } from '../../../src/runtime/scheduler';
import type { UsageRecord } from '../../../src/store/repositories/usage';
import { workerDeps } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  fakeAnthropic,
  FakeAnthropic,
} from '../../../../../tests/helpers/fake-anthropic';

/** Each step sends the whole conversation again, mostly from the cache. */
describe("a turn's tokens on Anthropic's models", () => {
  let office: OfficeDatabase;
  let scheduler: Scheduler;
  let backend: FakeAnthropic;
  let worker: WorkerInstance;
  let bus: DefaultMessageBus;
  let root: string;
  let recorded: UsageRecord[];

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-tokens-'));
    fs.writeFileSync(path.join(root, 'notes.md'), 'An office hums.');
    recorded = [];
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    backend = await fakeAnthropic();
    vi.stubEnv('ANTHROPIC_BASE_URL', backend.url);
    scheduler = new Scheduler({
      budgets: {
        turnLimits: { maxTokens: 1000 },
        exhausted: async () => false,
        record: async (call: UsageRecord) => {
          recorded.push(call);
        },
        blockedUntil: async () => undefined,
      } as any,
    });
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
        tools: { allowed: ['read_file'] },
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

  /** Sends a message whose turn would take five steps; gives those it took. */
  const steps = async () => {
    const read = { name: 'read_file', input: { path: 'notes.md' } };
    backend.calls = [read, read, read, read];
    await bus.publish({
      id: 'm1',
      from: 'ceo',
      to: 'worker:w1',
      intent: 'delegate',
      subject: 'Look',
      markdown: 'Look around.',
      createdAt: new Date().toISOString(),
    });
    await eventually(async () => {
      expect(backend.requests.length).toBeGreaterThan(0);
      expect(await worker.getStatus()).toBe('idle');
    });
    expect(backend.refused).toEqual([]);
    return backend.requests.length;
  };

  it('asks the API to cache the conversation as it grows', async () => {
    expect(await steps()).toBe(5);
    for (const request of backend.requests) {
      expect(request.cache_control).toEqual({ type: 'ephemeral' });
      // The API takes four markers, the one above included
      const markers = JSON.stringify(request).match(/"cache_control"/g)!;
      expect(markers.length).toBeLessThanOrEqual(4);
    }
  });

  it('counts what came from the cache for a tenth', async () => {
    // 5 x (10 + 390 / 10 + 5) = 270 of 1000; in full it would be 2025
    backend.usage = {
      input_tokens: 10,
      cache_read_input_tokens: 390,
      output_tokens: 5,
    };
    expect(await steps()).toBe(5);
  });

  it('records what was read from and written to the cache', async () => {
    backend.usage = {
      input_tokens: 10,
      cache_read_input_tokens: 60,
      cache_creation_input_tokens: 30,
      output_tokens: 5,
    };
    expect(await steps()).toBe(5);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      inputTokens: 500,
      cachedTokens: 300,
      cacheWriteTokens: 150,
      outputTokens: 25,
    });
    // Each request by itself, whose size may decide its price
    expect(recorded[0]!.requests).toEqual(
      Array(5).fill({
        inputTokens: 100,
        cachedTokens: 60,
        cacheWriteTokens: 30,
        outputTokens: 5,
      })
    );
  });

  it('counts what was not cached in full', async () => {
    backend.usage = {
      input_tokens: 10,
      cache_creation_input_tokens: 390,
      output_tokens: 5,
    };
    expect(await steps()).toBe(3);
  });
});

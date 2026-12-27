import { describe, it, expect, afterEach } from 'vitest';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { BackendLimiters } from '../../../src/runtime/backend-limiter';
import { Scheduler } from '../../../src/runtime/scheduler';
import type { BackendLimits } from '../../../src/runtime/backends/backend-service';
import { workerDeps } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import { fakeBackend, FakeBackend } from '../../../../../tests/helpers/fake-backend';

describe("a backend's max_tokens_per_call", () => {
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

  /** The longest answer the worker asks for in a turn. */
  const askedFor = async (limits: BackendLimits) => {
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    backend = await fakeBackend();
    scheduler = new Scheduler({ limiters: new BackendLimiters(() => limits) });
    const bus = new DefaultMessageBus();
    worker = new WorkerInstance(
      {
        id: 'w1',
        name: 'Ada',
        position: 'coder',
        root_directory: '.',
        backend: 'local',
        model: 'small',
      } as any,
      { id: 'coder', system_prompt: 'You code.', tools: {} } as any,
      new WorkerStore(office, 'w1'),
      workerDeps(bus, { scheduler, models: backend.models })
    );
    await worker.initialize();
    await bus.publish({
      id: 'm1',
      from: 'ceo',
      to: 'worker:w1',
      intent: 'delegate',
      subject: 'Hello',
      markdown: 'Say hello.',
      createdAt: new Date().toISOString(),
    });
    await eventually(() => expect(backend.requests).not.toHaveLength(0));
    return backend.requests[0]!.maxTokens;
  };

  it('caps every answer, so a model that runs on stops there', async () => {
    expect(await askedFor({ max_tokens_per_call: 1234 })).toBe(1234);
  });

  it('leaves the answer to the model without one', async () => {
    expect(await askedFor({})).toBeUndefined();
  });
});

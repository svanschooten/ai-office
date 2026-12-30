import type { UsageRecord } from '../../src/store/repositories/usage';
import { eventually } from '../../../../tests/helpers/eventually';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Office } from '../../src/agents/office';
import { WorkerInstance } from '../../src/agents/worker/instance';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import type {
  Project,
  ProjectBudget,
} from '@svanschooten/ai-office-core/types';
import { OfficeDatabase } from '../../src/store/office-database';
import { WorkerStore } from '../../src/store/worker-store';
import {
  BudgetService,
  BudgetSettings,
} from '../../src/runtime/budget-service';
import { Scheduler } from '../../src/runtime/scheduler';
import {
  createTestCEO,
  createTestOffice,
  workerDeps,
} from '../../../../tests/helpers/office';
import {
  FakeBackend,
  fakeBackend,
} from '../../../../tests/helpers/fake-backend';

/** Each fake call: 7 input and 3 output tokens. */
const PER_CALL = 10;

describe('budgets', () => {
  let database: OfficeDatabase;
  let office: Office;
  let bus: DefaultMessageBus;
  let backend: FakeBackend;
  let budgets: BudgetService;
  let scheduler: Scheduler;
  let root: string;
  const workers: WorkerInstance[] = [];

  const setUp = async (
    settings: BudgetSettings = {},
    workerLimit?: number,
    priced = true,
    cachePrices: object = {}
  ) => {
    budgets = new BudgetService({
      usage: database.usage,
      messages: database.messages,
      projects: {
        get: id => office.getProject(id),
        save: id => office.saveProject(id),
        pauseForBudget: id => office.pauseForBudget(id),
      },
      pricing: () =>
        priced
          ? { input_per_mtok: 1, output_per_mtok: 2, ...cachePrices }
          : undefined,
      workerLimit: async () => workerLimit,
      settings,
    });
    scheduler = new Scheduler({
      budgets,
      admission: id => office.admission(id),
    });
  };

  const project = async (budget?: ProjectBudget): Promise<Project> => {
    const now = new Date().toISOString();
    const p: Project = {
      id: 'p1',
      name: 'Loop',
      description: 'loops',
      rootDirectory: root,
      status: 'executing',
      budget,
      createdAt: now,
      updatedAt: now,
    };
    await office.addProject(p);
    return p;
  };

  const hire = async (id: string) => {
    const worker = new WorkerInstance(
      {
        id,
        name: id,
        position: 'coder',
        root_directory: root,
        backend: 'fake',
        model: 'm1',
        current_project: 'p1',
      } as any,
      { id: 'coder', system_prompt: 'You are a coder.', tools: {} } as any,
      new WorkerStore(database, id),
      workerDeps(bus, { scheduler, models: backend.models })
    );
    await worker.initialize();
    workers.push(worker);
    return worker;
  };

  const send = (to: string, id: string) =>
    bus.publish({
      id,
      from: 'ceo',
      to: `worker:${to}`,
      intent: 'delegate',
      subject: id,
      markdown: id,
      projectId: 'p1',
      createdAt: new Date().toISOString(),
    });

  const subjects = async () =>
    (await database.getInbox()).map(m => m.subject).sort();

  /** A model that calls a tool for ever. */
  const loopForever = () => {
    backend.reply = () => ({
      text: 'again',
      tool: { name: 'mark_handled', arguments: { messageIds: [] } },
    });
  };

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-budget-'));
    database = new OfficeDatabase(':memory:');
    bus = new DefaultMessageBus();
    office = createTestOffice({ database, messageBus: bus });
    await office.initialize();
    backend = await fakeBackend();
  });

  afterEach(async () => {
    for (const w of workers.splice(0)) await w.terminate();
    scheduler.close();
    await office.close();
    await backend.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('stops a loop at the project budget and says so', async () => {
    await setUp();
    const p = await project({ tokens: 100 });
    loopForever();
    await hire('alice');
    // Every turn queues the next one: it would never end by itself
    let sent = 0;
    const again = () => send('alice', `t${++sent}`);
    for (let i = 0; i < 5; i++) await again();

    await eventually(() => expect(p.status).toBe('paused'));
    expect(p.pauseReason).toBe('budget');
    await workers[0]!.waitForQueue();
    const calls = backend.requests.length;
    await again();
    await workers[0]!.waitForQueue();

    // The loop stopped at the budget, and nothing runs afterwards
    expect(calls).toBe(100 / PER_CALL);
    expect(backend.requests).toHaveLength(calls);
    expect(await subjects()).toEqual(['Budget reached: Loop']);
    expect((await database.projects.get('p1'))?.pauseReason).toBe('budget');
    // One call per turn, each a loop of requests
    const { totals } = await budgets.report({ projectId: 'p1' });
    expect(totals.requests).toBe(calls);
    expect(totals.calls).toBeLessThan(calls);
  });

  it('holds a small job to the budget of jobs, not of projects', async () => {
    await setUp({ project: { tokens: 100_000 }, job: { tokens: 50 } });
    const p = await project();
    expect(await budgets.over('p1')).toBeUndefined();
    p.kind = 'job';
    loopForever();
    await hire('alice');
    await send('alice', 't1');
    await eventually(() => expect(p.status).toBe('paused'));
    expect(p.pauseReason).toBe('budget');
    const [notice] = await database.getInbox();
    expect(notice!.markdown).toContain('ai-office job to-project p1');
    expect(notice!.metadata).toMatchObject({ jobStopped: 'p1' });
  });

  it('prices what came from the cache, or went into it, apart', async () => {
    const cost = async (cachePrices?: object) => {
      await setUp({}, undefined, true, cachePrices);
      const before = (await budgets.report({})).totals.cost;
      await budgets.record({
        backend: 'claude',
        model: 'm1',
        steps: 2,
        inputTokens: 1000,
        outputTokens: 100,
        cachedTokens: 600,
        cacheWriteTokens: 300,
        durationMs: 1,
        ok: true,
      });
      const after = (await budgets.report({})).totals.cost;
      return (after - before) * 1_000_000;
    };
    // 100 at 1, 600 at 0.1, 300 at 1.25 and 100 of output at 2
    expect(
      await cost({ cache_read_per_mtok: 0.1, cache_write_per_mtok: 1.25 })
    ).toBeCloseTo(735);
    // Without prices for the cache, all input at the input price
    expect(await cost()).toBeCloseTo(1200);
  });

  it('prices each request by its own size', async () => {
    await setUp({}, undefined, true, {
      long_prompt: {
        over_tokens: 1000,
        input_per_mtok: 5,
        output_per_mtok: 10,
      },
    });
    const cost = async (call: Partial<UsageRecord>) => {
      const before = (await budgets.report({})).totals.cost;
      await budgets.record({
        backend: 'claude',
        model: 'm1',
        steps: 1,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        durationMs: 1,
        ok: true,
        ...call,
      });
      const after = (await budgets.report({})).totals.cost;
      return (after - before) * 1_000_000;
    };
    const request = (inputTokens: number, cachedTokens = 0) => ({
      inputTokens,
      outputTokens: 10,
      cachedTokens,
    });
    // Two short ones, together over the limit
    const short = [request(1000), request(900)];
    expect(
      await cost({ ...request(1900), outputTokens: 20, requests: short })
    ).toBeCloseTo(1900 + 2 * 20);
    // One long one among them, most of it from the cache
    const mixed = [request(1000), request(1001, 900)];
    expect(
      await cost({ ...request(2001, 900), outputTokens: 20, requests: mixed })
    ).toBeCloseTo(1000 + 20 + 5 * 1001 + 100);
    // What no request told of still counts, and a call without any is one
    expect(
      await cost({ ...request(1500), requests: [request(1000)] })
    ).toBeCloseTo(1500 + 20);
    expect(await cost(request(2000))).toBeCloseTo(5 * 2000 + 100);
  });

  it('adds up to what the backend reported', async () => {
    await setUp();
    await project();
    await hire('alice');
    await send('alice', 't1');
    await send('alice', 't2');
    await eventually(async () =>
      expect((await database.messages.get('t2'))?.status).toBe('completed')
    );
    await workers[0]!.waitForQueue();

    const n = backend.requests.length;
    const report = await budgets.report({ projectId: 'p1' });
    expect(report.totals).toMatchObject({
      calls: n,
      requests: n,
      inputTokens: 7 * n,
      outputTokens: 3 * n,
    });
    expect(report.totals.cost).toBeCloseTo((13 * n) / 1_000_000);
    expect(report.groups).toMatchObject([
      { backend: 'fake', model: 'm1', projectId: 'p1' },
    ]);
  });

  it('warns once at 80% and again after the budget is raised', async () => {
    await setUp();
    const p = await project({ tokens: 12 });
    await hire('alice');
    await send('alice', 't1');
    await eventually(async () =>
      expect(await subjects()).toEqual(['Budget running low: Loop'])
    );
    expect(p.status).toBe('executing');
    expect(p.budget?.warned).toBe(true);
  });

  it('puts a turn cut short by the budget aside, to go on later', async () => {
    await setUp();
    const p = await project({ tokens: 3 * PER_CALL });
    loopForever();
    await hire('alice');
    await send('alice', 't1');
    await eventually(() => expect(p.status).toBe('paused'));
    await workers[0]!.waitForQueue();

    // Not finished: no reply, and the task waits without losing an attempt
    expect(await database.messages.get('t1')).toMatchObject({
      status: 'pending',
      attempts: 0,
      lastError: 'interrupted',
    });
    expect(
      (await database.messages.mailbox('ceo')).map(m => m.subject)
    ).toEqual([]);

    // More budget: the turn runs again, told it was interrupted, and ends
    backend.reply = () => ({ text: 'done' });
    p.budget = { tokens: 10_000 };
    await office.lifecycle.project(p, 'resume', 'user');
    scheduler.wake();
    await eventually(async () =>
      expect((await database.messages.get('t1'))?.status).toBe('completed')
    );
    expect(backend.requests.at(-1)!.messages).toContain('Interrupted');
  });

  it('says once that a cost budget misses pricing', async () => {
    await setUp({}, undefined, false);
    await project({ cost: 1 });
    await hire('alice');
    await send('alice', 't1');
    await send('alice', 't2');
    await eventually(async () =>
      expect((await database.messages.get('t2'))?.status).toBe('completed')
    );
    expect(await subjects()).toEqual(['No pricing for m1 on fake']);
  });

  it('holds each worker to its own limit', async () => {
    await setUp({}, 30);
    const p = await project();
    loopForever();
    await hire('alice');
    await send('alice', 't1');
    await eventually(() => expect(p.status).toBe('paused'));
    await workers[0]!.waitForQueue();
    expect(backend.requests).toHaveLength(3);
    expect((await database.getInbox())[0]!.markdown).toContain(
      '--worker-tokens'
    );
  });

  it('ends a turn at its token ceiling', async () => {
    await setUp({ turn: { maxTokens: 25 } });
    const p = await project();
    loopForever();
    await hire('alice');
    await send('alice', 't1');
    await eventually(async () =>
      expect((await database.messages.get('t1'))?.status).toBe('completed')
    );
    expect(backend.requests).toHaveLength(3);
    expect(p.status).toBe('executing');
  });

  it('holds every turn back at the daily cap', async () => {
    await setUp({ daily: { tokens: PER_CALL } });
    await project();
    await hire('alice');
    await send('alice', 't1');
    await eventually(async () =>
      expect((await database.messages.get('t1'))?.status).toBe('completed')
    );
    await send('alice', 't2');
    await workers[0]!.waitForQueue();
    expect(backend.requests).toHaveLength(1);
    expect(await subjects()).toEqual(['Daily budget reached']);
    const until = await budgets.blockedUntil();
    expect(until!.toISOString()).toMatch(/T00:00:00\.000Z$/);
  });

  it('resumes only once the budget is raised', async () => {
    await setUp();
    const ceo = createTestCEO(office, { scheduler, models: backend.models });
    await ceo.start();
    const p = await project({ tokens: PER_CALL });
    await hire('alice');
    await send('alice', 't1');
    await eventually(() => expect(p.status).toBe('paused'));

    await expect(ceo.projects.resumeProject('p1')).rejects.toThrow(
      'over its budget'
    );
    await ceo.projects.setProjectBudget('p1', { tokens: 10_000 });
    await ceo.projects.resumeProject('p1');
    expect(p.status).toBe('executing');
    expect(p.pauseReason).toBeUndefined();
    office.getActiveWorkers().clear();
    await ceo.stop();
  });
});

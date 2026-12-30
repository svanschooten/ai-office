/** A worker whose command waits for another sandbox of the project. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { BackendLimiters } from '../../../src/runtime/backend-limiter';
import { EventBus } from '../../../src/runtime/event-bus';
import { SandboxRoom } from '../../../src/runtime/execution/sandbox-room';
import { withProtectedPaths } from '../../../src/runtime/execution/sandbox-turns';
import type { RunRequest } from '../../../src/runtime/execution/types';
import { Scheduler } from '../../../src/runtime/scheduler';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
  fakeBackend,
} from '../../../../../tests/helpers/fake-backend';
import { workerDeps } from '../../../../../tests/helpers/office';

const LIMIT = 2;

describe('a worker that waits for a sandbox', () => {
  let office: OfficeDatabase;
  let events: EventBus;
  let scheduler: Scheduler;
  let bus: DefaultMessageBus;
  let backend: FakeBackend;
  let root: string;
  let workers: WorkerInstance[];
  /** Ends the command of each sandbox that started, in that order. */
  let running: Array<() => void>;
  let room: SandboxRoom;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-sandbox-wait-'));
    fs.mkdirSync(path.join(root, 'secrets'));
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    events = new EventBus(office.events);
    bus = new DefaultMessageBus();
    backend = await fakeBackend();
    scheduler = new Scheduler({
      maxParallelTurns: LIMIT,
      limiters: new BackendLimiters(() => ({ max_concurrent: LIMIT })),
    });
    scheduler.listen(events);
    workers = [];
    running = [];
    room = new SandboxRoom(() => undefined);
    backend.reply = ({ messages }) => {
      const latest = (JSON.parse(messages) as { role: string }[]).at(-1);
      return latest?.role !== 'tool' && messages.includes('RUN')
        ? {
            text: '',
            tool: { name: 'execute_command', arguments: { command: 'make' } },
          }
        : { text: 'done' };
    };
  });

  afterEach(async () => {
    for (const w of workers) await w.terminate();
    scheduler.close();
    await office.close();
    await backend.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** The real queue of sandboxes, around a program that is ended by hand. */
  const execution = {
    config: {},
    runner: async () => ({
      kind: 'docker' as const,
      run: (request: RunRequest) =>
        withProtectedPaths(
          root,
          request.forbiddenPaths,
          request.signal,
          () =>
            new Promise(resolve =>
              running.push(() =>
                resolve({
                  stdout: 'made',
                  stderr: '',
                  exitCode: 0,
                  truncated: false,
                  timedOut: false,
                })
              )
            ),
          room
        ),
    }),
  };

  /** With other `forbidden` paths, its sandbox can't run beside another's. */
  const hire = async (id: string, forbidden: string[] = []) => {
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
      {
        id: 'coder',
        system_prompt: 'You are a coder.',
        tools: {
          allowed: ['execute_command'],
          execute_command: { allowed_commands: ['make'] },
        },
        workspace: { forbidden_paths: forbidden },
      } as any,
      new WorkerStore(office, id, events),
      workerDeps(bus, {
        scheduler,
        events,
        models: backend.models,
        execution: execution as any,
      })
    );
    await worker.initialize();
    workers.push(worker);
    return worker;
  };

  const send = (to: string, text: string) =>
    bus.publish({
      id: `${to}-1`,
      from: 'ceo',
      to: `worker:${to}`,
      intent: 'delegate',
      subject: text,
      markdown: text,
      createdAt: new Date().toISOString(),
    });
  const completed = (to: string) =>
    eventually(async () =>
      expect((await office.messages.get(`${to}-1`))?.status).toBe('completed')
    );
  const shown = async (id: string) => {
    const { status, waitReason } = (await office.workers.get(id))!;
    return `${status} ${waitReason ?? ''}`.trim();
  };

  it('is shown so, and others get its turn and its place on the backend', async () => {
    await hire('ann');
    await hire('bob', ['secrets/']);
    await hire('cas');
    await send('ann', 'RUN');
    await eventually(() => expect(running).toHaveLength(1));
    await send('bob', 'RUN');
    await eventually(async () =>
      expect(await shown('bob')).toBe('waiting sandbox')
    );
    expect(scheduler.snapshot()).toMatchObject({
      running: ['worker:ann', 'worker:bob'],
      standing: ['worker:bob'],
      backends: { fake: 1 },
    });

    // Both limits are 2, and two turns have begun
    await send('cas', 'Say hello');
    await completed('cas');
    expect(await shown('bob')).toBe('waiting sandbox');

    running[0]!();
    await completed('ann');
    await eventually(() => expect(running).toHaveLength(2));
    await eventually(async () => expect(await shown('bob')).toBe('working'));
    running[1]!();
    await completed('bob');
    expect(backend.requests.at(-1)!.messages).toContain('made');
    await eventually(async () => expect(await shown('bob')).toBe('idle'));
    expect(scheduler.snapshot()).toMatchObject({
      standing: [],
      backends: { fake: 0 },
    });
  });

  it('says so when it waits for room on the PC, and stops waiting when paused', async () => {
    room.configure({
      maxSandboxes: 1,
      minFreeMemoryMb: 0,
      sandboxMemoryMb: 500,
    });
    await hire('ann');
    const bob = await hire('bob');
    const cas = await hire('cas');
    await send('ann', 'RUN');
    await eventually(() => expect(running).toHaveLength(1));
    await send('bob', 'RUN');
    await eventually(async () =>
      expect(await shown('bob')).toBe('waiting room')
    );
    await send('cas', 'RUN');
    await eventually(async () =>
      expect(await shown('cas')).toBe('waiting room')
    );
    expect(scheduler.snapshot()).toMatchObject({
      standing: ['worker:bob', 'worker:cas'],
      backends: { fake: 1 },
    });
    // At work for the stall monitor
    expect(cas.isGenerating).toBe(true);

    await bob.pause();
    await eventually(() => expect(bob.isGenerating).toBe(false));
    expect(await shown('bob')).toBe('paused user');
    expect(room.status()).toMatchObject({ running: 1, waiting: 1 });

    running[0]!();
    await completed('ann');
    await eventually(() => expect(running).toHaveLength(2));
    running[1]!();
    await completed('cas');
    expect(room.status()).toMatchObject({ running: 0, waiting: 0 });
  });

  it('stays paused by you when what it waits for changes at that moment', async () => {
    await hire('ann');
    const bob = await hire('bob', ['secrets/']);
    await send('ann', 'RUN');
    await eventually(() => expect(running).toHaveLength(1));
    await send('bob', 'RUN');
    await eventually(async () =>
      expect(await shown('bob')).toBe('waiting sandbox')
    );
    const setState = (bob as any).setState.bind(bob);
    let paused: Promise<void> | undefined;
    // The pause is just ahead of the worker's own change
    vi.spyOn(bob as any, 'setState').mockImplementation(async event => {
      if (event === 'wake' && paused === undefined) {
        paused = bob.pause();
        await eventually(async () =>
          expect(await shown('bob')).toBe('paused user')
        );
      }
      await setState(event);
    });

    await bob.setTurnWait('room');
    await paused;

    expect(await shown('bob')).toBe('paused user');
    running[0]!();
    await completed('ann');
  });

  it('can be paused while it waits, and leaves nothing behind', async () => {
    await hire('ann');
    const bob = await hire('bob', ['secrets/']);
    await send('ann', 'RUN');
    await eventually(() => expect(running).toHaveLength(1));
    await send('bob', 'RUN');
    await eventually(async () =>
      expect(await shown('bob')).toBe('waiting sandbox')
    );

    await bob.pause();
    await eventually(() => expect(bob.isGenerating).toBe(false));
    expect(await shown('bob')).toBe('paused user');
    expect(scheduler.snapshot()).toMatchObject({
      standing: [],
      backends: { fake: 1 },
    });

    running[0]!();
    await completed('ann');
    await bob.resume();
    await eventually(() => expect(running).toHaveLength(2));
    running[1]!();
    await completed('bob');
    expect(scheduler.snapshot().backends).toEqual({ fake: 0 });
  });
});

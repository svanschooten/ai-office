import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { OfficeEvent } from '@svanschooten/ai-office-core/events';
import type { BenchmarkResult } from '@svanschooten/ai-office-core/benchmarks';
import { positionsOf, setupsOf } from '../../src/benchmark/positions';
import { changedSince } from '../../src/benchmark/resume';

const event = (actor: string, type: string, data: object) =>
  ({
    type,
    actor,
    data,
    ...(actor.startsWith('worker:') ? { workerId: actor.slice(7) } : {}),
  }) as unknown as OfficeEvent;
const hire = (id: string, position: string) =>
  ({
    ...event('ceo', 'worker.hired', { name: id, position }),
    workerId: id,
  }) as OfficeEvent;
const call = (actor: string, inputTokens: number) =>
  event(actor, 'llm.call', {
    durationMs: 1550,
    ok: true,
    inputTokens,
    outputTokens: 1,
  });
const move = (taskId: string, from: string, to: string, owner?: string) =>
  event('system', 'task.updated', { taskId, from, to, owner });

describe('what each position did', () => {
  it('adds up the workers of a position, and keeps the CEO apart', () => {
    const runs = positionsOf(
      [
        call('ceo', 10),
        hire('c1', 'coder'),
        hire('c2', 'coder'),
        hire('t1', 'tester'),
        call('worker:c1', 100),
        call('worker:c2', 200),
        event('worker:c1', 'tool.call', { tool: 'read_file', ok: true }),
        event('worker:c2', 'tool.call', { tool: 'read_file', ok: false }),
        event('worker:c1', 'turn.finished', { ok: true, cutShort: true }),
        event('worker:c2', 'turn.finished', { ok: false }),
      ],
      new Map([
        ['c1', 0.1],
        ['c2', 0.2],
        ['t1', 0],
        ['ceo', 0.05],
      ])
    );

    expect(runs.map(({ position }) => position)).toEqual([
      'ceo',
      'coder',
      'tester',
    ]);
    expect(runs[0]).toMatchObject({ workers: 1, cost: 0.05 });
    expect(runs[1]).toMatchObject({
      workers: 2,
      tokens: { input: 300, cached: 0, output: 2 },
      modelSeconds: 3.1,
      cost: 0.3,
      toolCalls: { total: 2, failed: 1 },
      tools: { read_file: { total: 2, failed: 1 } },
      turns: { total: 2, failed: 1, cutShort: 1 },
    });
  });

  it('names every tool as a result file allows', () => {
    const [ceo] = positionsOf([
      event('ceo', 'tool.call', { tool: 'Docs/Read File', ok: true }),
    ]);
    expect(Object.keys(ceo!.tools)).toEqual(['docs-read-file']);
  });

  it('counts a task with whoever had it at the time', () => {
    const runs = positionsOf([
      hire('c1', 'coder'),
      hire('w1', 'writer'),
      event('worker:pm', 'task.created', { taskId: 'T1', owner: 'c1' }),
      move('T1', 'in_progress', 'blocked', 'c1'),
      event('system', 'task.checks', {
        taskId: 'T1',
        owner: 'c1',
        sentBack: true,
      }),
      // Not good enough: someone else does it again
      move('T1', 'review', 'todo', 'w1'),
      move('T1', 'review', 'done', 'w1'),
      // Accepted twice, it is done once
      move('T1', 'done', 'done', 'w1'),
      move('T2', 'review', 'done', 'c1'),
      move('T2', 'done', 'ready', 'c1'),
    ]);

    expect(runs.map(({ position, tasks }) => [position, tasks])).toEqual([
      ['coder', { done: 0, sentBack: 2, blocked: 1 }],
      ['writer', { done: 1, sentBack: 0, blocked: 0 }],
    ]);
    expect(runs[0]).not.toHaveProperty('cost');
  });

  it('says whose template was changed, whatever its model', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'positions-'));
    const own = path.join(dir, 'own');
    const shipped = path.join(dir, 'shipped');
    const write = (folder: string, id: string, text: string) => {
      fs.mkdirSync(path.join(folder, 'positions'), { recursive: true });
      fs.writeFileSync(path.join(folder, 'positions', `${id}.yaml`), text);
    };
    try {
      write(shipped, 'ceo', 'model: a\nsystem_prompt: x');
      write(shipped, 'coder', 'default_model: a\nsystem_prompt: x');
      write(shipped, 'writer', 'default_model: a\nsystem_prompt: x');
      write(own, 'ceo', '# mine\nsystem_prompt: x\nmodel: b');
      write(own, 'coder', 'default_model: b\nsystem_prompt: y');

      expect(
        setupsOf(['ceo', 'coder', 'writer', 'gone'], own, shipped)
      ).toMatchObject([
        { position: 'ceo', model: 'b', template: 'shipped' },
        { position: 'coder', model: 'b', template: 'changed' },
        { position: 'writer', model: 'a', template: 'shipped' },
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('goes by what comes with the office in a base run, wherever it starts', () => {
    const team = setupsOf(['coder'], path.join(os.tmpdir(), 'no-office'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'positions-'));
    fs.mkdirSync(path.join(dir, 'positions'));
    fs.writeFileSync(
      path.join(dir, 'positions', 'coder.yaml'),
      'id: coder\nsystem_prompt: mine\n'
    );
    const before = process.cwd();
    try {
      process.chdir(dir);
      expect(
        changedSince({ team } as BenchmarkResult, undefined, undefined)
      ).toEqual([]);
    } finally {
      process.chdir(before);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

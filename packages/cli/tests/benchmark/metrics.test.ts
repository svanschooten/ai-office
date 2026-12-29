import type { OfficeEvent } from '@svanschooten/ai-office-core/events';
import { metrics } from '../../src/benchmark/metrics';
import { NODE_18 } from '../../src/benchmark/small-projects';

let seq = 0;
/** An event at `second` seconds into the run. */
function event(
  second: number,
  type: string,
  actor: string,
  data: Record<string, unknown> = {},
  workerId?: string
): OfficeEvent {
  return {
    seq: ++seq,
    ts: new Date(Date.UTC(2026, 11, 9, 12, 0, second)).toISOString(),
    type,
    actor,
    workerId,
    data,
    prevHash: '',
    hash: '',
  } as OfficeEvent;
}

const call = (actor: string, ok: boolean, input: number, output: number) =>
  event(2, 'llm.call', actor, {
    backend: 'lmstudio',
    model: 'm',
    durationMs: 1,
    ok,
    inputTokens: input,
    outputTokens: output,
    ...(ok ? { cachedTokens: 10 } : {}),
  });

const PM = 'worker:worker-pm';
const CODER = 'worker:worker-coder';

const checked = (sentBack: boolean, outcome: string) =>
  event(5, 'task.checks', CODER, {
    taskId: 'T1',
    sentBack,
    results: [{ id: 'tests', outcome, required: true }],
  });

/** A run: a task sent back once, a dead message, a stall, then completed. */
const RUN = [
  event(0, 'project.created', 'user', { rootDirectory: '/p' }),
  call('ceo', true, 1000, 100),
  event(1, 'worker.hired', 'ceo', { position: 'project-manager' }, 'worker-pm'),
  event(1, 'worker.hired', 'ceo', { position: 'coder' }, 'worker-coder'),
  event(3, 'task.created', PM, { taskId: 'T1', to: 'todo' }),
  event(3, 'task.created', PM, { taskId: 'T2', to: 'todo' }),
  call(PM, true, 2000, 200),
  call(CODER, false, 0, 0),
  call(CODER, true, 3000, 300),
  event(4, 'tool.call', CODER, { tool: 'write_file', ok: true }),
  event(4, 'tool.call', CODER, { tool: 'run_code', ok: false }),
  event(5, 'task.updated', CODER, {
    taskId: 'T1',
    from: 'in_progress',
    to: 'review',
  }),
  checked(true, 'failed'),
  checked(false, 'passed'),
  // Without a sandbox: nothing ran
  checked(false, 'not_run'),
  event(6, 'task.updated', PM, { taskId: 'T1', from: 'review', to: 'ready' }),
  event(7, 'task.updated', PM, { taskId: 'T1', from: 'review', to: 'done' }),
  event(7, 'task.updated', PM, { taskId: 'T2', from: 'todo', to: 'cancelled' }),
  // Accepted again: still one task done
  event(8, 'task.updated', PM, { taskId: 'T1', from: 'done', to: 'done' }),
  event(8, 'message.failed', CODER, { reason: 'refused' }),
  event(8, 'message.failed', CODER, { reason: 'dead', dead: true }),
  event(9, 'message.sent', 'ceo', { subject: 'The project stalled' }),
  event(9, 'turn.finished', PM, { ok: true, durationMs: 1 }),
  event(9, 'turn.finished', CODER, { ok: false, durationMs: 1 }),
  event(30, 'project.completed', PM),
  event(31, 'turn.finished', PM, { ok: true, durationMs: 1 }),
];

describe('eval projects', () => {
  it.each([
    'Node 18',
    'Node.js 18',
    'Node.js v18',
    'Node.js version 18',
    'Node.js **18**',
    '**Node.js** 18',
    'Node.js\u00a018',
    'NodeJS (18)',
  ])('knows %s for Node.js 18', text => {
    expect(NODE_18.test(`Support for ${text} is gone.`)).toBe(true);
  });

  it.each(['Node.js 20', 'Node.js 180', 'Node.js, and 18 fixes'])(
    'does not take %s for it',
    text => {
      expect(NODE_18.test(text)).toBe(false);
    }
  );
});

describe('eval metrics', () => {
  it('counts what a run did, from its event log', () => {
    const inbox = [
      {
        text: "[notification] Project stalled\n\nProject 'P' has made no progress since 12:00, also after its project manager was asked.",
      },
      { text: 'Something else' },
    ];
    expect(metrics(RUN, inbox)).toEqual({
      completed: true,
      seconds: 30,
      tasks: { created: 2, done: 1, sentBack: 1 },
      checkRuns: { total: 2, sentBack: 1 },
      turns: { total: 3, failed: 1 },
      modelCalls: { total: 4, failed: 1 },
      toolCalls: { total: 2, failed: 1 },
      deadMessages: 1,
      redeliveries: 0,
      unbackedClaims: 0,
      stalls: { asked: 1, escalated: 1 },
      tokens: { input: 6000, output: 600, cached: 30 },
      tokensByPosition: {
        ceo: { input: 1000, output: 100, cached: 10 },
        'project-manager': { input: 2000, output: 200, cached: 10 },
        coder: { input: 3000, output: 300, cached: 10 },
      },
    });
  });

  it('times a run that never completed up to its last event', () => {
    const unfinished = RUN.filter(e => e.type !== 'project.completed');
    expect(metrics(unfinished)).toMatchObject({
      completed: false,
      seconds: 31,
    });
  });

  it('counts a review that gives a task to someone else as sending it back', () => {
    const reassigned = [
      event(0, 'task.updated', PM, {
        taskId: 'T1',
        from: 'review',
        to: 'todo',
      }),
    ];
    expect(metrics(reassigned).tasks.sentBack).toBe(1);
  });

  describe('turns that repeat or claim too much', () => {
    /** A turn of the PM at `second`, on `messages`, running `tools`. */
    const turn = (
      second: number,
      messages: string[],
      tools: string[] = [],
      ok = true,
      messageType = 'mail'
    ) => [
      event(second, 'turn.started', PM, {
        messageId: messages[0],
        messageIds: messages,
      }),
      ...tools.map(tool => event(second, 'tool.call', PM, { tool, ok: true })),
      event(second, 'turn.finished', PM, {
        messageId: messages[0],
        messageType,
        messageIds: messages,
        ok,
        durationMs: 1,
      }),
    ];
    const answer = (second: number, content: string) => ({
      workerId: 'worker-pm',
      content,
      createdAt: new Date(Date.UTC(2026, 11, 9, 12, 0, second)).toISOString(),
    });

    it('counts a turn that takes up a message again', () => {
      const log = [
        ...turn(10, ['m1']),
        ...turn(20, ['m1', 'm2']),
        ...turn(30, ['m1']),
        ...turn(40, ['m3']),
      ];
      expect(metrics(log).redeliveries).toBe(2);
    });

    it('does not count a turn that failed and ran again', () => {
      const log = [...turn(10, ['m1'], [], false), ...turn(20, ['m1'])];
      expect(metrics(log).redeliveries).toBe(0);
    });

    it('does not count a task that goes on after its question', () => {
      const task = (second: number, tools: string[] = []) =>
        turn(second, ['t1'], tools, true, 'task');
      const asked = [...task(10, ['ask_worker']), ...task(20)];
      expect(metrics(asked).redeliveries).toBe(0);
      // Back again without a new question, it counts
      expect(metrics([...asked, ...task(30)]).redeliveries).toBe(1);
    });

    it('does not take a function named like a tool for a call', () => {
      const log = turn(10, ['m1']);
      const answers = [answer(10, 'respond(req, res) calls escalate(error).')];
      expect(metrics(log, [], answers).unbackedClaims).toBe(0);
    });

    it('measures no claims when the answers could not be read', () => {
      expect(metrics([], [], null).unbackedClaims).toBeNull();
    });

    it('counts the claims the office caught, once each', () => {
      const [started, finished] = turn(10, ['m1']);
      const log = [
        started!,
        event(10, 'turn.unbacked_claim', PM, {
          turnId: 't',
          unbacked: ['task_update'],
          markup: false,
        }),
        finished!,
      ];
      // What was stored of it is not counted again
      const answers = [answer(10, 'task_update(task_id: T1)')];
      expect(metrics(log, [], answers).unbackedClaims).toBe(1);
      // Cleaned away, it still counts
      expect(metrics(log, [], [answer(10, '')]).unbackedClaims).toBe(1);
    });

    it('counts answers that claim calls their turn did not make', () => {
      const log = [
        ...turn(10, ['m1'], ['task_update', 'notify_worker']),
        ...turn(20, ['m2']),
        ...turn(30, ['m3'], ['task_update']),
        ...turn(40, ['m4']),
        ...turn(50, ['m5'], ['read_file']),
        ...turn(60, ['m6'], ['task_update']),
      ];
      const answers = [
        // Backed: the office's record of what ran
        answer(
          10,
          'Accepted.\n\n(Done in this turn: task_update(task_id: T1, status: done); notify_worker(workerId: w).)'
        ),
        // Nothing ran
        answer(
          20,
          '(Done in this turn: task_update(task_id: T2, status: done).)'
        ),
        // The record written twice
        answer(
          30,
          '(Done in this turn: task_update(task_id: T2).)\n\n(Done in this turn: task_update(task_id: T2).)'
        ),
        // A call the backend couldn't parse
        answer(40, '<tool_call>{"name": "task_update"}</tool_call>'),
        // Only a lookup ran, and the answer names a function of the project
        answer(50, 'merge(a, b) keeps its input; read_file(path) showed it.'),
        // A copy of the record the office opens a prompt with
        answer(
          60,
          '[Office record] In your previous turn you called: task_update with task_id T2.'
        ),
        // No turn of this worker ended then
        answer(90, 'task_update(task_id: T9)'),
      ];
      expect(metrics(log, [], answers).unbackedClaims).toBe(4);
    });
  });

  it('measures nothing of an empty log', () => {
    expect(metrics([])).toMatchObject({
      completed: false,
      seconds: 0,
      tokens: { input: 0, output: 0, cached: 0 },
      tokensByPosition: {},
      stalls: { asked: 0, escalated: 0 },
    });
  });
});

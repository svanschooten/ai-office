import * as fs from 'fs';
import * as path from 'path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import type { MessageBus } from '@svanschooten/ai-office-core/message-bus';
import type { PositionConfig } from '@svanschooten/ai-office-core/config/positions';
import { builtinMessageTemplates } from '@svanschooten/ai-office-core/config/message-templates';
import type { EventInput } from '@svanschooten/ai-office-core/events';
import { ProjectCheckpoints } from '../../../src/agents/ceo/checkpoints';
import type { CeoContext } from '../../../src/agents/ceo/context';
import { createManagerTools } from '../../../src/agents/worker/manager-tools';
import { Oversight } from '../../../src/agents/ceo/oversight';
import type { Office } from '../../../src/agents/office';
import type {
  ExecutionRunner,
  RunRequest,
  RunResult,
} from '../../../src/runtime/execution/types';
import { TaskBoardService } from '../../../src/runtime/task-board';
import { TaskChecks } from '../../../src/runtime/task-checks';
import {
  createTestOffice,
  positionsOf,
} from '../../../../../tests/helpers/office';
import { tempDir } from '../../runtime/execution/helpers';

const passes: RunResult = {
  stdout: 'all good',
  stderr: '',
  exitCode: 0,
  truncated: false,
  timedOut: false,
};
const fails: RunResult = { ...passes, stdout: '3 tests failed', exitCode: 1 };

const lead = { workerId: 'worker-lead', name: 'Lea', projectId: 'p1' };
const ada = { workerId: 'worker-ada', projectId: 'p1' };

describe('completing a project with checks', () => {
  let root: string;
  let office: Office;
  let board: TaskBoardService;
  /** Whose result counts as accepted. */
  let accepted: string[];
  let oversight: Oversight;
  let runner: ExecutionRunner | null;
  let run: ReturnType<
    typeof vi.fn<(request: RunRequest) => Promise<RunResult>>
  >;
  let events: EventInput[];

  const define = (text: string) =>
    fs.writeFileSync(path.join(root, '.ai-office/checks.yaml'), text);

  const hire = (id: string, name: string, extra: object = {}) =>
    office.getDatabase().workers.saveConfig(
      {
        id,
        name,
        position: 'coder',
        root_directory: root,
        backend: 'b',
        model: 'm',
        brave_mode: false,
        spawned_by: 'ceo',
        spawned_at: new Date().toISOString(),
        current_project: 'p1',
        ...extra,
      },
      'idle'
    );

  beforeEach(async () => {
    root = tempDir('completion');
    fs.mkdirSync(path.join(root, '.ai-office'));
    office = createTestOffice();
    await office.initialize();
    const now = new Date().toISOString();
    await office.addProject({
      id: 'p1',
      name: 'Atlas',
      description: 'd',
      rootDirectory: root,
      status: 'executing',
      createdAt: now,
      updatedAt: now,
    });
    await hire('worker-lead', 'Lea', {
      position: 'project-manager',
      role: 'project_manager',
      lead: true,
    });
    await hire('worker-ada', 'Ada');
    run = vi
      .fn<(request: RunRequest) => Promise<RunResult>>()
      .mockResolvedValue(passes);
    runner = { kind: 'docker', run };
    events = [];
    const database = office.getDatabase();
    const sink = {
      emit: async (e: EventInput) => void events.push(e),
    } as never;
    board = new TaskBoardService({
      database,
      messageBus: office.getMessageBus(),
      events: sink,
      project: id => office.getProject(id),
      checks: new TaskChecks({
        database,
        execution: () => ({
          runner: async () => runner,
          status: async () => ({
            configured: 'auto',
            available: runner !== null,
            reason: 'No execution runner available',
          }),
        }),
      }),
    });
    oversight = new Oversight({
      board,
      office,
      events: sink,
      positions: positionsOf(),
      messageBus: office.getMessageBus(),
      templates: builtinMessageTemplates(),
      accept: async id => accepted.push(id),
    });
    accepted = [];
    define('checks:\n  - { id: tests, command: npm test }\n' +
      '  - { id: style, command: npm run lint, required: false }\n');
  });

  afterEach(async () => {
    await office.stopProjectEngine('p1');
    await office.getDatabase().close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const create = (title: string, extra: object = {}) =>
    board.create(lead, {
      title,
      description: title,
      definitionOfDone: 'It works',
      owner: 'Ada',
      ...extra,
    });
  /** A task planned without its checks, and accepted. */
  const unchecked = async (title = 'Write it') => {
    const { id } = await create(title, { checks: ['none'] });
    await board.submit(ada, id, 'done');
    await board.update(lead, id, { status: 'done' });
  };
  const complete = (signal?: AbortSignal) =>
    oversight.completeProject(lead, 'All of it', signal);
  const status = () => office.getProject('p1')?.status;
  const notices = async () =>
    (await office.getDatabase().messages.mailbox('user')).map(
      m => `${m.subject}\n${m.markdown}`
    );

  it('runs the required checks on the result, also when no task had them', async () => {
    await unchecked();
    expect(run).not.toHaveBeenCalled();
    await complete();

    expect(status()).toBe('completed');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({
      args: ['-c', 'exec 2>&1\nnpm test'],
      workspace: root,
    });
    expect(events.find(e => e.type === 'project.checks')?.data).toMatchObject({
      passed: true,
      results: [{ id: 'tests', outcome: 'passed' }],
    });
    const [notice] = await notices();
    expect(notice).toContain('All of it');
    expect(notice).toContain('tests (`npm test`): passed');
    expect(notice).toContain(
      'accepted without passing these checks themselves:\n- T1 Write it (tests)'
    );
  });

  it('does not complete it while one fails, and tells the user once', async () => {
    run.mockResolvedValue(fails);
    await unchecked();
    await expect(complete()).rejects.toThrow(
      /not complete.*3 tests failed.*task_create/s
    );
    await expect(complete()).rejects.toThrow('not complete');

    expect(status()).toBe('executing');
    expect(await notices()).toHaveLength(1);
    expect((await notices())[0]).toContain("Atlas isn't finished");
    expect((await notices())[0]).toContain('message send pm:p1');
    expect(events.some(e => e.type === 'project.completed')).toBe(false);

    // Mended, or the check was changed
    run.mockResolvedValue(passes);
    await complete();
    expect(status()).toBe('completed');
    const inbox = await office.getDatabase().messages.mailbox('user');
    expect(inbox.map(m => [m.subject, m.status])).toEqual([
      ['Project Completed', 'pending'],
      ["Atlas isn't finished: its checks fail", 'completed'],
    ]);
  });

  it('waits for you at a checkpoint for the result, once the checks pass', async () => {
    await board.checkpoints.add('p1', { kind: 'result' });
    await unchecked();
    run.mockResolvedValueOnce(fails);
    await expect(complete()).rejects.toThrow('not complete');
    expect(await board.checkpoints.waiting('p1')).toBeUndefined();

    expect(await complete()).toContain('not completed yet');
    expect(status()).toBe('executing');
    expect(await board.checkpoints.list('p1')).toMatchObject([
      { id: 'C1', status: 'waiting' },
    ]);
    expect(await oversight.awaitsCompletion(lead)).toBe(false);
    // Asked again, it doesn't run the checks for nothing
    const runs = run.mock.calls.length;
    expect(await complete()).toContain('C1');
    expect(run).toHaveBeenCalledTimes(runs);

    await board.checkpoints.approve('p1', 'C1');
    expect(await oversight.awaitsCompletion(lead)).toBe(true);
    expect(await complete()).toBeUndefined();
    expect(status()).toBe('completed');
  });

  describe('declared complete before you approved the last checkpoint', () => {
    let yours: ProjectCheckpoints;
    let sent: MockInstance<MessageBus['publish']>;
    const told = () => sent.mock.calls.map(([m]) => m.markdown);

    beforeEach(async () => {
      yours = new ProjectCheckpoints({
        office,
        board,
        oversight,
        requireRunning: () => undefined,
      } as unknown as CeoContext);
      await board.checkpoints.add('p1', { kind: 'result' });
      await unchecked();
      await complete();
      sent = vi.spyOn(office.getMessageBus(), 'publish');
    });

    it('is completed by the office, with what the manager said', async () => {
      await yours.approve('p1', 'C1');
      await vi.waitFor(() => expect(status()).toBe('completed'));
      await vi.waitFor(() => expect(accepted).toEqual(['p1']));
      await vi.waitFor(async () =>
        expect((await notices())[0]).toContain('All of it')
      );
      expect(told()).toEqual([]);
      await yours.complete('p1');
      expect(await notices()).toHaveLength(1);
    });

    it('is completed once it goes on, when it was paused', async () => {
      const project = office.getProject('p1')!;
      project.status = 'paused';
      await yours.approve('p1', 'C1');
      expect(await board.checkpoints.completionToFinish('p1')).toBeDefined();
      expect(status()).toBe('paused');
      project.status = 'executing';
      await yours.complete('p1');
      await vi.waitFor(() => expect(status()).toBe('completed'));
    });

    it('goes back to the manager when the checks fail after all', async () => {
      run.mockResolvedValue(fails);
      await yours.approve('p1', 'C1');
      await vi.waitFor(() =>
        expect(told()).toEqual([
          expect.stringContaining('could not be completed'),
        ])
      );
      expect(status()).toBe('executing');
      expect(await board.checkpoints.completionToFinish('p1')).toBeUndefined();
      // Repaired, it isn't what you approved
      run.mockResolvedValue(passes);
      expect(await complete()).toContain('C1');
    });

    it('is not while there is more to do', async () => {
      await create('One more thing');
      // They see the result again, with that
      await expect(yours.approve('p1', 'C1')).rejects.toThrow('reached');
      expect(await board.checkpoints.completionToFinish('p1')).toBeUndefined();
      expect(status()).toBe('executing');
    });
  });

  it('is not got around by cancelling the task that fails', async () => {
    run.mockResolvedValue(fails);
    await unchecked('Read the brief');
    await create('Write it');
    await board.submit(ada, 'T2', 'done');
    await board.block(ada, 'T2', 'The tests need a server');
    await board.update(lead, 'T2', { status: 'cancelled' });
    await expect(complete()).rejects.toThrow('not complete');

    define('checks: []\n');
    await complete();
    expect(status()).toBe('completed');
    const notice = (await notices()).find(n => n.includes('All of it'));
    expect(notice).toContain(
      'Tasks that were cancelled:\n- T2 Write it: The tests need a server'
    );
    expect(notice).not.toContain('accepted without');
  });

  it('adds the required checks of the positions', async () => {
    await office.getDatabase().templateVersions.save('v1', {
      id: 'coder',
      checks: [
        { id: 'types', command: 'tsc', timeout_seconds: 5, required: true },
        { id: 'tests', command: 'other', timeout_seconds: 5, required: true },
      ],
      execution: { image: 'node:22' },
    } as unknown as PositionConfig);
    await hire('worker-ada', 'Ada', { template_version: 'v1' });
    await unchecked();
    await complete();
    expect(run.mock.calls.map(([r]) => [r.args![1], r.image])).toEqual([
      ['exec 2>&1\nnpm test', undefined],
      ['exec 2>&1\ntsc', 'node:22'],
    ]);
  });

  it('keeps the checks of a worker who left, if its work was accepted', async () => {
    const { templateVersions, workers } = office.getDatabase();
    for (const id of ['types', 'unused']) {
      await templateVersions.save(id, {
        id,
        checks: [{ id, command: id, timeout_seconds: 5, required: true }],
      } as unknown as PositionConfig);
    }
    await hire('worker-ada', 'Ada', { template_version: 'types' });
    await hire('worker-bob', 'Bob', { template_version: 'unused' });
    await unchecked();
    await workers.updateState('worker-ada', { status: 'terminated' });
    await workers.updateState('worker-bob', { status: 'terminated' });
    await complete();
    expect(run.mock.calls.map(([r]) => r.args![1])).toEqual([
      'exec 2>&1\nnpm test',
      'exec 2>&1\ntypes',
    ]);
  });

  it('runs them again when work was finished while they ran', async () => {
    await unchecked();
    run.mockImplementationOnce(async () => {
      await unchecked('One more thing');
      return passes;
    });
    await complete();
    expect(status()).toBe('completed');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('does not complete it when work finished meanwhile fails them', async () => {
    await unchecked();
    run.mockImplementationOnce(async () => {
      await unchecked('One more thing');
      return passes;
    });
    run.mockResolvedValue(fails);
    await expect(complete()).rejects.toThrow('not complete');
    expect(status()).toBe('executing');
  });

  it('completes it without a sandbox, and says what did not run', async () => {
    runner = null;
    await unchecked();
    await complete();
    expect(status()).toBe('completed');
    expect((await notices()).join('\n')).toContain(
      'tests (`npm test`): not run: No execution runner available'
    );
  });

  it('runs nothing while a task is open, or without checks', async () => {
    await create('Write it');
    await expect(complete()).rejects.toThrow('Not every task is done');
    expect(run).not.toHaveBeenCalled();

    define('checks: []\n');
    await board.submit(ada, 'T1', 'done');
    await board.update(lead, 'T1', { status: 'done' });
    await complete();
    expect(run).not.toHaveBeenCalled();
    expect(events.some(e => e.type === 'project.checks')).toBe(false);
    expect((await notices()).join()).not.toContain('checks');
  });

  it('looks at the board again once the checks ran, and runs them once', async () => {
    await unchecked();
    let finish!: (result: RunResult) => void;
    run.mockReturnValue(new Promise(resolve => (finish = resolve)));
    const first = complete();
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    await expect(complete()).rejects.toThrow('running already');
    await create('One more thing');
    finish(passes);
    await expect(first).rejects.toThrow('Not every task is done');
    expect(status()).toBe('executing');
  });

  it('is stopped with the turn that asked for it', async () => {
    await unchecked();
    const stop = new AbortController();
    run.mockImplementation(async () => {
      stop.abort(new Error('office stopping'));
      return passes;
    });
    const tools = createManagerTools({
      oversight: () => oversight,
      config: { id: 'worker-lead', name: 'Lea', current_project: 'p1' },
    } as unknown as Parameters<typeof createManagerTools>[0]);
    const tool = tools.project_complete() as unknown as {
      execute(input: unknown, context: unknown): Promise<unknown>;
    };
    await expect(
      tool.execute({ summary: 'All of it' }, { abortSignal: stop.signal })
    ).rejects.toThrow('office stopping');
    expect(status()).toBe('executing');
    expect(await notices()).toEqual([]);
  });
});

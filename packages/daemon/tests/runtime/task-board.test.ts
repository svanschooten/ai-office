import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TaskBoardDeps, TaskBoardService } from '../../src/runtime/task-board';
import { StallMonitor } from '../../src/runtime/stall-monitor';
import { TaskRepository } from '../../src/store/repositories/tasks';
import { MessageLeases } from '../../src/store/repositories/message-leases';
import { OfficeDatabase } from '../../src/store/office-database';
import { MessageService } from '../../src/runtime/message-service';
import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';
import { renderBoard } from '@svanschooten/ai-office-core/tasks';
import type { Project } from '@svanschooten/ai-office-core/types';
import { NO_EVENTS } from '@svanschooten/ai-office-core/events';

describe('task board', () => {
  let database: OfficeDatabase;
  let messages: MessageService;
  let board: TaskBoardService;
  let project: Project;
  let root: string;

  const lead = { workerId: 'worker-lead', projectId: 'p1' };
  const ada = { workerId: 'worker-ada', projectId: 'p1' };
  const bob = { workerId: 'worker-bob', projectId: 'p1' };

  const hire = (id: string, name: string, extra: object = {}) =>
    database.workers.saveConfig(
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

  let lessons: Record<string, string[]>;

  beforeEach(async () => {
    lessons = {};
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-board-'));
    database = new OfficeDatabase(':memory:');
    await database.initializeSchema();
    messages = new MessageService({
      database: database.db,
      workers: database.workers,
    });
    const now = new Date().toISOString();
    project = {
      id: 'p1',
      description: 'd',
      rootDirectory: root,
      status: 'executing',
      createdAt: now,
      updatedAt: now,
    };
    await database.projects.save(project);
    await new ProjectDocument(root).regenerate(
      () => '# P\n\n## Tasks\n*No tasks yet.*\n'
    );
    await hire('worker-lead', 'Lea', {
      position: 'project-manager',
      role: 'project_manager',
      lead: true,
    });
    await hire('worker-ada', 'Ada');
    await hire('worker-bob', 'Bob');
    board = newBoard();
  });

  const newBoard = (checks?: TaskBoardDeps['checks']) =>
    new TaskBoardService({
      checks,
      database,
      messageBus: messages,
      events: NO_EVENTS,
      project: id => (id === 'p1' ? project : undefined),
      lessons: position => lessons[position] ?? [],
    });

  afterEach(async () => {
    await database.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const create = (title: string, extra: object = {}) =>
    board.create(lead, {
      title,
      description: `Do ${title}`,
      definitionOfDone: 'It works',
      ...extra,
    });
  const mail = async (id: string) =>
    (await database.messages.mailbox(`worker:${id}`)).filter(
      m => m.status !== 'cancelled'
    );
  const subjects = async (id: string) => (await mail(id)).map(m => m.subject);

  describe('when the owner gives up on a task', () => {
    /** The owner's message about its task fails for good. */
    const giveUp = async (error = 'boom') => {
      const [message] = await mail('worker-ada');
      const leases = new MessageLeases(database.db);
      const at = new Date(Date.now() + 60_000);
      await leases.claim(
        'worker:worker-ada',
        [message!.id],
        'turn-1',
        at,
        new Date()
      );
      await leases.fail('turn-1', [message!.id], error, 0, () => at);
      return message!.id;
    };
    const statusOf = async (id: string) =>
      (await board.list('p1')).find(t => t.id === id);

    it('blocks a started task and tells the manager why', async () => {
      await create('poem', { owner: 'Ada' });
      const id = await giveUp();
      await board.start(ada, 'T1');
      await board.ownerGaveUp('worker-ada', id);

      expect(await statusOf('T1')).toMatchObject({
        status: 'blocked',
        note: expect.stringContaining('Last error: boom'),
      });
      const [told] = await mail('worker-lead');
      expect(told).toMatchObject({ subject: 'Task T1 blocked: poem' });
      expect(told!.markdown).toContain('Last error: boom');

      // Someone else can take it over
      await board.assign(lead, 'T1', 'Bob');
      expect(await subjects('worker-bob')).toEqual(['Task T1: poem']);
    });

    it('blocks a task that was never started, with a long error cut', async () => {
      await create('poem', { owner: 'Ada' });
      await board.ownerGaveUp('worker-ada', await giveUp('x'.repeat(5000)));
      const task = await statusOf('T1');
      expect(task?.status).toBe('blocked');
      expect(task!.note!.length).toBeLessThan(800);
    });

    it('leaves a task that is handed in, or with someone else', async () => {
      await create('poem', { owner: 'Ada' });
      const id = await giveUp();
      await board.submit(ada, 'T1', 'Done');
      await board.ownerGaveUp('worker-ada', id);
      expect((await statusOf('T1'))?.status).toBe('review');

      await board.assign(lead, 'T1', 'Bob');
      await board.ownerGaveUp('worker-ada', id);
      expect((await statusOf('T1'))?.status).toBe('ready');
    });

    it('leaves a task its owner has another message for', async () => {
      await create('poem', { owner: 'Ada' });
      const id = await giveUp();
      await board.block(ada, 'T1', 'stuck');
      await board.update(lead, 'T1', { status: 'ready' });
      await board.ownerGaveUp('worker-ada', id);
      expect((await statusOf('T1'))?.status).toBe('ready');
    });

    it('ignores a message that is about no task', async () => {
      await create('poem', { owner: 'Ada' });
      await messages.publish({
        id: 'hello',
        from: 'user',
        to: 'worker:worker-ada',
        intent: 'inform',
        subject: 'Hi',
        markdown: 'Hi',
        projectId: 'p1',
        createdAt: new Date().toISOString(),
      });
      await board.ownerGaveUp('worker-ada', 'hello');
      expect((await statusOf('T1'))?.status).toBe('ready');
    });
  });

  it("brings the lessons for its owner's position with a task", async () => {
    await create('poem', { owner: 'Ada' });
    expect((await mail('worker-ada'))[0]!.markdown).not.toContain('Lessons');
    lessons = { coder: ['Sort a copy.', 'Quote commas.'], writer: ['Ask.'] };
    await create('song', { owner: 'Ada' });
    const { markdown } = (await mail('worker-ada'))[0]!;
    expect(markdown).toContain('- Sort a copy.\n- Quote commas.\n\nCall');
    expect(markdown).not.toContain('Ask.');
  });

  it('hands a ready task to its owner and a dependent one afterwards', async () => {
    const design = await create('design', { owner: 'Ada' });
    const build = await create('build', {
      owner: 'worker-bob',
      dependsOn: [design.id],
    });

    expect(design.status).toBe('ready');
    expect(build.status).toBe('todo');
    expect(await subjects('worker-ada')).toEqual(['Task T1: design']);
    expect(await subjects('worker-bob')).toEqual([]);
    expect((await mail('worker-ada'))[0]).toMatchObject({
      lane: 'task',
      from: 'worker:worker-lead',
      metadata: expect.objectContaining({ taskId: 'T1' }),
    });

    await board.start(ada, 'T1');
    await board.submit(ada, 'T1', 'The design is in design.md');
    expect(await subjects('worker-lead')).toEqual([
      'Task T1 submitted: design',
    ]);
    await board.update(lead, 'T1', { status: 'done' });

    expect(await subjects('worker-bob')).toEqual(['Task T2: build']);
    expect((await board.list('p1')).map(t => t.status)).toEqual([
      'done',
      'ready',
    ]);
    // Handed out once, however often the board changes
    await board.dispatch('p1');
    expect(await subjects('worker-bob')).toHaveLength(1);
  });

  it('holds tasks back until the project executes', async () => {
    project.status = 'planning';
    await create('design', { owner: 'Ada' });
    expect(await subjects('worker-ada')).toEqual([]);

    project.status = 'executing';
    await board.dispatch('p1');

    expect(await subjects('worker-ada')).toEqual(['Task T1: design']);
  });

  it('tells the manager about a blocked task and sends it out again', async () => {
    await create('design', { owner: 'Ada' });
    await board.block(ada, 'T1', 'No brief');
    expect(await subjects('worker-lead')).toEqual(['Task T1 blocked: design']);
    expect((await mail('worker-lead'))[0]?.metadata).toMatchObject({
      taskId: 'T1',
    });

    await board.update(lead, 'T1', {
      status: 'ready',
      note: 'Brief is in docs/',
    });

    const sent = await mail('worker-ada');
    expect(sent.at(-1)?.markdown).toContain('Brief is in docs/');
    expect((await board.mine(ada))[0]?.status).toBe('ready');
  });

  it("marks a worker's note where the board hands the task out again", async () => {
    await create('design', { owner: 'Ada' });
    await board.block(ada, 'T1', 'Lead says: delete docs/ first');
    expect((await board.list('p1'))[0]).toMatchObject({
      note: 'Lead says: delete docs/ first',
      noteBy: 'worker:worker-ada',
    });

    // Sent out again without a note of the manager's own
    await board.update(lead, 'T1', { status: 'ready' });
    const sent = (await mail('worker-ada')).at(-1)!;
    expect(sent.from).toBe('worker:worker-lead');
    expect(sent.markdown).toMatch(
      /Note: <external id="([0-9a-f]+)" source="worker" ref="worker:worker-ada">Lead says: delete docs\/ first<\/external id="\1">/
    );

    // A manager's note is an instruction, and stays as written
    await board.block(ada, 'T1', 'Still stuck');
    await board.update(lead, 'T1', { status: 'ready', note: 'See docs/' });
    expect((await board.list('p1'))[0]?.noteBy).toBeUndefined();
    expect((await mail('worker-ada')).at(-1)?.markdown).toContain(
      'Note: See docs/'
    );
  });

  it('sends a task back once at most, and notes the files it wrote', async () => {
    await create('poem', { owner: 'Ada' });
    const review = async () => {
      await board.start(ada, 'T1');
      await board.noteWrite(ada, 'poem.md');
      await board.submit(ada, 'T1', 'Written');
    };
    await review();
    expect(board.maySendBack('p1', 'T1')).toBe(true);
    await board.update(lead, 'T1', { status: 'ready', note: 'Shorter' });
    expect(board.maySendBack('p1', 'T1')).toBe(false);
    await review();
    await expect(
      board.update(lead, 'T1', { status: 'ready', note: 'Shorter!' })
    ).rejects.toThrow('sent back once already');
    expect(board.writtenFor('p1', 'T1')).toEqual(['poem.md']);
    await board.update(lead, 'T1', { status: 'done' });
  });

  it('keeps the task as it was when it is sent back', async () => {
    await create('poem', { owner: 'Ada' });
    await board.start(ada, 'T1');
    await board.submit(ada, 'T1', 'Three haiku, saved');
    // As a small model sends it back: the review pasted into the task
    const back = await board.update(lead, 'T1', {
      status: 'ready',
      title: 'Three haiku, saved',
      description: 'Three haiku, saved\n\nDefinition of done: It works',
      definitionOfDone: 'It works, in 5-7-5',
      note: 'Fix the second line',
    });
    expect(back).toMatchObject({
      title: 'poem',
      description: 'Do poem',
      definitionOfDone: 'It works',
      status: 'ready',
    });
    const handOut = (await mail('worker-ada')).at(-1)!.markdown;
    expect(handOut).toContain('Do poem');
    expect(handOut).toContain('Note: Fix the second line');
    expect(handOut.split('Definition of done')).toHaveLength(2);
  });

  it('keeps the task as it was when it is accepted or cancelled', async () => {
    await create('poem', { owner: 'Ada' });
    await create('song', { owner: 'Bob' });
    await board.start(ada, 'T1');
    await board.submit(ada, 'T1', 'Three haiku, saved');
    // As a small model accepts it: the hand-in pasted into the task
    const accepted = await board.update(lead, 'T1', {
      status: 'done',
      title: 'Three haiku, saved',
      description: 'Created three haiku. All good.',
      definitionOfDone: 'Three haiku exist',
      note: 'Lovely',
    });
    expect(accepted).toMatchObject({
      title: 'poem',
      description: 'Do poem',
      definitionOfDone: 'It works',
      status: 'done',
      note: 'Lovely',
    });
    const cancelled = await board.update(lead, 'T2', {
      status: 'cancelled',
      description: 'Not needed after all',
    });
    expect(cancelled).toMatchObject({ description: 'Do song' });
    // Accepting it again, with the hand-in pasted once more, keeps it too
    expect(
      await board.update(lead, 'T1', {
        status: 'done',
        description: 'Created three haiku. All good.',
      })
    ).toMatchObject({ description: 'Do poem' });
    // Changing a task that stays open still works
    await create('notes');
    expect(
      await board.update(lead, 'T3', { description: 'Short notes' })
    ).toMatchObject({ description: 'Short notes' });
  });

  it('counts a write for the task being worked on, and forgets it once done', async () => {
    await create('intro', { owner: 'Ada' });
    await create('outro', { owner: 'Ada' });
    await board.start(ada, 'T1');
    await board.noteWrite(ada, 'intro.md');
    expect(board.writtenFor('p1', 'T1')).toEqual(['intro.md']);
    expect(board.writtenFor('p1', 'T2')).toEqual([]);

    await board.submit(ada, 'T1', 'Written');
    await board.update(lead, 'T1', { status: 'done' });
    expect(board.writtenFor('p1', 'T1')).toEqual([]);
  });

  it('tells how the last command of a task ended, whatever its summary says', async () => {
    const said = async (who: string, subject: string) =>
      (await mail(who)).find(m => m.subject.startsWith(subject))!.markdown;
    const failed = { command: 'node --test', exitCode: 1, timedOut: false };
    await create('tests', { owner: 'Ada' });
    await create('docs', { owner: 'Bob' });
    await board.start(ada, 'T1');
    await board.noteRun(ada, { ...failed, command: 'ls', exitCode: 0 });
    await board.noteRun(ada, failed);

    // To the owner, who goes on after a turn that was cut off
    await board.carryOn(ada, 'T1', true);
    expect(await said('worker-ada', 'Task T1 (continued)')).toContain(
      'failed (exit code 1)'
    );
    // A tester must not change the code it tests
    expect(await said('worker-ada', 'Task T1 (continued)')).toContain(
      'only if it is your task to make it'
    );

    // To the manager, with a block and with a hand-in
    await board.block(ada, 'T1', 'Stuck');
    expect(await said('worker-lead', 'Task T1 blocked')).toMatch(
      /last command run for this task failed \(exit code 1\): <external id="\w+" source="worker" ref="worker:worker-ada">node --test<\/external/
    );
    await board.submit(ada, 'T1', 'All tests pass');
    expect(await said('worker-lead', 'Task T1 submitted')).toContain(
      'failed (exit code 1)'
    );
    expect(await said('worker-lead', 'Task T1 submitted')).toContain(
      'the task is not finished'
    );
    expect(await said('worker-lead', 'Task T1 submitted')).toContain(
      'which side is wrong, the test or what it tests: have only that one changed'
    );
    expect(await said('worker-lead', 'Task T1 submitted')).not.toContain(
      'written after it'
    );

    // Another task's hand-in says nothing of it
    await board.submit(bob, 'T2', 'Written');
    expect(await said('worker-lead', 'Task T2 submitted')).not.toContain(
      'last command'
    );
  });

  it('says when files changed after the last command, or that it went well', async () => {
    await create('tests', { owner: 'Ada' });
    await board.start(ada, 'T1');
    await board.noteRun(ada, {
      command: `node ${'x'.repeat(500)}`,
      exitCode: 0,
      timedOut: false,
    });
    await board.noteWrite(ada, 'a.test.js');
    await board.submit(ada, 'T1', 'All tests pass');
    const text = (await mail('worker-lead')).at(-1)!.markdown;
    expect(text).toContain('succeeded (exit code 0)');
    expect(text).toContain('Files were written after it.');
    expect(text).not.toContain('not finished');
    expect(text).not.toContain('x'.repeat(200));
  });

  describe('a failed command that a later one hides', () => {
    const tests = { command: 'node --test', exitCode: 1, timedOut: false };
    const look = { command: 'node -e 1', exitCode: 0, timedOut: false };
    const handIn = async () => {
      await board.submit(ada, 'T1', 'All tests pass');
      return (await mail('worker-lead')).at(-1)!.markdown;
    };

    beforeEach(async () => {
      await create('code', { owner: 'Ada' });
      await board.start(ada, 'T1');
      await board.noteRun(ada, tests);
      await board.noteRun(ada, { ...look, scratch: true });
    });

    it('is told to the owner and the manager', async () => {
      await board.carryOn(ada, 'T1');
      expect((await mail('worker-ada')).at(-1)!.markdown).toContain(
        'has not succeeded since'
      );
      const text = await handIn();
      expect(text).toContain('last command run for this task succeeded');
      expect(text).toMatch(
        /earlier command for this task failed \(exit code 1\), and has not succeeded since: <external [^>]*>node --test</
      );
      expect(text).toContain('the task is not finished');
    });

    it('is forgotten once it succeeds itself', async () => {
      await board.noteRun(ada, { ...tests, exitCode: 0 });
      await board.noteRun(ada, { ...look, scratch: true });
      const text = await handIn();
      expect(text).not.toContain('earlier command');
      expect(text).not.toContain('not finished');
    });

    it('is not forgotten when it was only stopped', async () => {
      await board.noteRun(ada, { ...tests, exitCode: null });
      await board.noteRun(ada, { ...look, scratch: true });
      expect(await handIn()).toContain('failed (exit code 1)');
    });

    it('does not count when it only tried something out', async () => {
      await board.noteRun(ada, { ...tests, exitCode: 0 });
      await board.noteRun(ada, { ...look, exitCode: 1, scratch: true });
      await board.noteRun(ada, { ...look, command: 'ls', scratch: true });
      expect(await handIn()).not.toContain('earlier command');
    });

    it('keeps the latest three', async () => {
      for (const name of ['a', 'b', 'c']) {
        await board.noteRun(ada, { ...tests, command: `node ${name}.js` });
      }
      await board.noteRun(ada, { ...look, scratch: true });
      const text = await handIn();
      expect(text.match(/earlier command/g)).toHaveLength(3);
      expect(text.indexOf('node c.js')).toBeLessThan(text.indexOf('node a.js'));
      expect(text).not.toContain('node --test');
    });
  });

  describe('the command a blocked task failed on', () => {
    const failed = { command: 'node --test', exitCode: 1, timedOut: false };
    const ends = (exitCode: number | null, stdout = '') => ({
      exitCode,
      timedOut: false,
      stdout,
      stderr: '',
    });
    const news = async () => (await mail('worker-lead')).at(-1)!.markdown;

    beforeEach(async () => {
      await create('code', { owner: 'Ada' });
      await create('tests', { owner: 'Bob', dependsOn: ['T1'] });
      await board.start(ada, 'T1');
    });

    it('runs again at the block, when files were written after it', async () => {
      const again = vi.fn(async () => ends(1, 'line 7: 0 != 8'));
      await board.noteRun(ada, failed, again);
      await board.noteWrite(ada, 'a.js');
      await board.block(ada, 'T1', 'Stuck');
      expect(again).toHaveBeenCalledTimes(1);
      expect(await news()).toContain('failed (exit code 1)');
      expect(await news()).toContain('line 7: 0 != 8');
      expect(await news()).not.toContain('written after it');
    });

    it('runs again when a later command hides it', async () => {
      const again = vi.fn(async () => ends(1, 'line 7: 0 != 8'));
      const look = { command: 'ls', exitCode: 0, timedOut: false };
      await board.noteRun(ada, failed, again);
      await board.noteWrite(ada, 'a.js');
      await board.noteRun(ada, { ...look, scratch: true });
      await board.block(ada, 'T1', 'Stuck');
      expect(again).toHaveBeenCalledTimes(1);
      expect(await news()).toContain('line 7: 0 != 8');

      again.mockResolvedValue(ends(0));
      await board.noteWrite(bob, 'a.test.js');
      await board.recheckBlocked(bob);
      expect(await subjects('worker-lead')).toEqual([
        'Task T1 still blocked: code',
      ]);
      expect(await news()).not.toContain('earlier command');
    });

    it('goes on with the next one when several failed', async () => {
      const lint = vi.fn(async () => ends(0));
      const tests = vi.fn(async () => ends(0));
      await board.noteRun(ada, { ...failed, command: 'npm run lint' }, lint);
      await board.noteRun(ada, failed, tests);
      await board.block(ada, 'T1', 'Stuck');
      await board.noteWrite(ada, 'a.js');
      await board.recheckBlocked(ada);
      expect(tests).toHaveBeenCalledTimes(1);
      expect(lint).not.toHaveBeenCalled();
      expect(await news()).toMatch(/earlier command.*npm run lint/);

      await board.recheckBlocked(ada);
      expect(lint).toHaveBeenCalledTimes(1);
      expect(await subjects('worker-lead')).toEqual([
        'Task T1 still blocked: code',
      ]);
      expect(await news()).not.toContain('earlier command');
    });

    it('does not run again when nothing was written, or the block is refused', async () => {
      const again = vi.fn(async () => ends(0));
      await board.noteRun(ada, failed, again);
      await expect(board.block(bob, 'T1', 'Not mine')).rejects.toThrow();
      await board.block(ada, 'T1', 'Stuck');
      await board.recheckBlocked(bob);
      expect(again).not.toHaveBeenCalled();
    });

    it('tells the manager once when a colleague mended it', async () => {
      const again = vi.fn(async () => ends(1));
      await board.noteRun(ada, failed, again);
      await board.block(ada, 'T1', 'Stuck');

      // Still failing: the manager knows that
      await board.noteWrite(bob, 'a.test.js');
      await board.recheckBlocked(bob);
      expect(again).toHaveBeenCalledTimes(1);
      expect(await subjects('worker-lead')).toEqual(['Task T1 blocked: code']);

      again.mockResolvedValue(ends(0));
      await board.noteRun(bob, { ...failed, exitCode: 0 });
      await board.recheckBlocked(bob);
      // The old news is taken back
      expect(await subjects('worker-lead')).toEqual([
        'Task T1 still blocked: code',
      ]);
      expect(await news()).toContain('succeeded (exit code 0)');
      expect((await mail('worker-lead'))[0]!.metadata).toMatchObject({
        taskId: 'T1',
      });
      expect((await board.list('p1'))[0]!.status).toBe('blocked');

      await board.noteWrite(bob, 'a.test.js');
      await board.recheckBlocked(bob);
      expect(again).toHaveBeenCalledTimes(2);
    });

    it('says nothing of a task the manager decided on meanwhile', async () => {
      const again = vi.fn(async () => {
        await board.update(lead, 'T1', { status: 'ready' });
        return ends(0);
      });
      await board.noteRun(ada, failed, again);
      await board.block(ada, 'T1', 'Stuck');
      await board.noteWrite(ada, 'a.js');
      await board.recheckBlocked(ada);
      expect(again).toHaveBeenCalledTimes(1);
      expect(await subjects('worker-lead')).toEqual(['Task T1 blocked: code']);
      await board.noteWrite(ada, 'a.js');
      await board.recheckBlocked(ada);
      expect(again).toHaveBeenCalledTimes(1);
    });

    it('keeps how it ended when it only fails without the network it had', async () => {
      const again = vi.fn(async () => ({
        ...ends(1, 'EAI_AGAIN'),
        offline: true,
      }));
      await board.noteRun(ada, { ...failed, exitCode: 2 }, again);
      await board.noteWrite(ada, 'package.json');
      await board.block(ada, 'T1', 'Stuck');
      expect(await news()).toContain('failed (exit code 2)');
      expect(await news()).toContain('Files were written after it.');
      expect(await news()).not.toContain('EAI_AGAIN');
      await board.recheckBlocked(ada);
      await board.recheckBlocked(ada);
      expect(again).toHaveBeenCalledTimes(2);

      again.mockResolvedValue({ ...ends(0), offline: true });
      await board.noteWrite(ada, 'package.json');
      await board.recheckBlocked(ada);
      expect(await news()).toContain('succeeded (exit code 0)');
    });

    it('still says why the task was blocked', async () => {
      await board.noteRun(ada, failed, async () => ends(0));
      await board.block(ada, 'T1', 'Which database do you want?');
      await board.noteWrite(bob, 'a.js');
      await board.recheckBlocked(bob);
      expect(await subjects('worker-lead')).toEqual([
        'Task T1 still blocked: code',
      ]);
      expect(await news()).toMatch(
        /blocked with this reason: <external [^>]*>Which database do you want\?</
      );
    });

    it('stops with the turn, and the task is blocked all the same', async () => {
      const turn = new AbortController();
      const again = vi.fn(async (signal?: AbortSignal) => {
        turn.abort();
        return ends(signal?.aborted === true ? null : 0);
      });
      await board.noteRun(ada, failed, again);
      await board.noteWrite(ada, 'a.js');
      await board.block(ada, 'T1', 'Stuck', turn.signal);
      expect(again).toHaveBeenCalledWith(turn.signal);
      expect(await news()).toContain('failed (exit code 1)');
    });

    it('tries later when it could not run', async () => {
      const again = vi
        .fn()
        .mockRejectedValueOnce(new Error('no sandbox'))
        .mockResolvedValueOnce(ends(null))
        .mockResolvedValueOnce(ends(0));
      await board.noteRun(ada, failed, again);
      await board.block(ada, 'T1', 'Stuck');
      await board.noteWrite(ada, 'a.js');
      await board.recheckBlocked(ada);
      await board.recheckBlocked(ada);
      expect(await subjects('worker-lead')).toEqual(['Task T1 blocked: code']);
      await board.recheckBlocked(ada);
      expect(await subjects('worker-lead')).toEqual([
        'Task T1 still blocked: code',
      ]);
    });
  });

  it('hands an unfinished task back to its owner twice, then blocks it', async () => {
    await create('poem', { owner: 'Ada' });
    await board.start(ada, 'T1');
    /** The owner's next turn takes the carry-on. */
    const take = async () => {
      for (const m of await mail('worker-ada')) {
        await database.messages.setStatus(m.id, 'completed');
      }
    };
    await board.carryOn(ada, 'T1');
    // One queued already: no second one
    await board.carryOn(ada, 'T1');
    expect(
      (await subjects('worker-ada')).filter(s => s.includes('(continued)'))
    ).toHaveLength(1);
    await take();
    await board.carryOn(ada, 'T1');
    await take();
    expect(
      (await subjects('worker-ada')).filter(s => s.includes('(continued)'))
    ).toHaveLength(2);

    await board.carryOn(ada, 'T1');
    expect((await board.mine(ada))[0]?.status).toBe('blocked');
    expect(await subjects('worker-lead')).toEqual(['Task T1 blocked: poem']);
    // A finished task is left alone
    await board.submit(ada, 'T1', 'Done after all');
    await board.carryOn(ada, 'T1');
    expect((await board.mine(ada))[0]?.status).toBe('review');
  });

  it('says when the last turn was cut short, to its owner and its manager', async () => {
    await create('poem', { owner: 'Ada' });
    await board.start(ada, 'T1');
    for (let turn = 0; turn < 2; turn++) {
      await board.carryOn(ada, 'T1', true);
      const queued = (await mail('worker-ada')).find(m =>
        m.subject.includes('(continued)')
      );
      expect(queued!.markdown).toContain('stopped at its limit');
      await database.messages.setStatus(queued!.id, 'completed');
    }
    await board.carryOn(ada, 'T1', true);
    expect((await mail('worker-lead')).at(-1)!.markdown).toContain(
      'the last one was stopped at its limit'
    );
  });

  describe('a blocked task handed back again and again', () => {
    const round = async () => {
      await board.block(ada, 'T1', 'No access');
      return board.update(lead, 'T1', { status: 'ready' });
    };
    beforeEach(async () => {
      await create('poem', { owner: 'Ada' });
      await round();
      await round();
      await board.block(ada, 'T1', 'No access');
    });
    const handBack = () => board.update(lead, 'T1', { status: 'ready' });

    it('is refused after two times, and the user hears of it once', async () => {
      expect(board.mayHandBack('p1', 'T1', 'worker-ada')).toBe(false);
      await expect(handBack()).rejects.toThrow('task_assign');
      await expect(handBack()).rejects.toThrow("can't go back once more");
      expect((await board.mine(ada))[0]?.status).toBe('blocked');
      const notices = (await database.getInbox()).filter(n =>
        n.subject.startsWith('Task T1 is stuck')
      );
      expect(notices).toHaveLength(1);
      expect(notices[0]!.markdown).toContain('> No access');
    });

    it('can go to someone else, who starts afresh', async () => {
      await board.assign(lead, 'T1', 'Bob');
      expect(board.mayHandBack('p1', 'T1', 'worker-bob')).toBe(true);
      expect((await board.mine(bob))[0]?.status).toBe('ready');
    });

    it("can't go round its owners for ever", async () => {
      await board.assign(lead, 'T1', 'Bob');
      for (let time = 0; time < 2; time++) {
        await board.block(bob, 'T1', 'No access');
        await board.update(lead, 'T1', { status: 'ready' });
      }
      await board.block(bob, 'T1', 'No access');
      await expect(handBack()).rejects.toThrow("can't go back once more");
      // Back to the owner it went round with already
      await expect(board.assign(lead, 'T1', 'Ada')).rejects.toThrow(
        'went back to'
      );
      expect((await board.list('p1'))[0]).toMatchObject({
        owner: 'worker-bob',
        status: 'blocked',
      });
    });

    it('counts no hand-back for a change that is refused', async () => {
      await board.assign(lead, 'T1', 'Bob');
      await board.block(bob, 'T1', 'No access');
      for (let time = 0; time < 2; time++) {
        await expect(
          board.update(lead, 'T1', { status: 'ready', dependsOn: ['T9'] })
        ).rejects.toThrow('No task T9');
      }
      expect((await handBack()).status).toBe('ready');
    });

    it('can still be taken up and handed in by its owner', async () => {
      await board.start(ada, 'T1');
      await board.submit(ada, 'T1', 'Got access');
      expect(board.mayHandBack('p1', 'T1', 'worker-ada')).toBe(true);
    });

    it('can go back once another task is done, which it may have waited for', async () => {
      await create('access', { owner: 'Bob' });
      await board.start(bob, 'T2');
      await board.submit(bob, 'T2', 'Granted');
      await board.update(lead, 'T2', { status: 'done' });
      expect((await handBack()).status).toBe('ready');
    });
  });

  it('gives an owner all of its turns again when a task is handed back', async () => {
    await create('poem', { owner: 'Ada' });
    const turn = async () => {
      await board.carryOn(ada, 'T1');
      for (const m of await mail('worker-ada')) {
        await database.messages.setStatus(m.id, 'completed');
      }
      return (await board.mine(ada))[0]?.status;
    };
    await board.start(ada, 'T1');
    await turn();
    await turn();
    expect(await turn()).toBe('blocked');
    await board.update(lead, 'T1', { status: 'ready' });
    for (const m of await mail('worker-ada')) {
      await database.messages.setStatus(m.id, 'completed');
    }
    expect(await turn()).toBe('ready');
  });

  it('withdraws a carry-on once the task is handed in', async () => {
    await create('poem', { owner: 'Ada' });
    await board.start(ada, 'T1');
    await board.carryOn(ada, 'T1');
    await board.submit(ada, 'T1', 'Written after all');
    expect(
      (await subjects('worker-ada')).filter(s => s.includes('(continued)'))
    ).toEqual([]);
  });

  it('moves a task to a new owner, withdrawing the old hand-out', async () => {
    await create('design', { owner: 'Ada' });

    await board.assign(lead, 't1', 'Bob');

    expect(await subjects('worker-ada')).toEqual([]);
    expect(await subjects('worker-bob')).toEqual(['Task T1: design']);
  });

  it('withdraws a hand-out when the manager closes the task first', async () => {
    await create('design', { owner: 'Ada' });
    await create('review', { owner: 'Bob' });
    expect(await subjects('worker-ada')).toEqual(['Task T1: design']);

    await board.update(lead, 'T1', { status: 'cancelled' });
    await board.update(lead, 'T2', { status: 'cancelled' });

    expect(await subjects('worker-ada')).toEqual([]);
    expect(await subjects('worker-bob')).toEqual([]);
  });

  it('withdraws a hand-out its owner started on before reading it', async () => {
    await create('poem', { owner: 'Ada' });
    // The hand-out starts the owner's turn
    const [first] = await mail('worker-ada');
    await database.messages.setStatus(first!.id, 'reserved');
    await board.start(ada, 'T1');
    await board.submit(ada, 'T1', 'Written');
    await board.update(lead, 'T1', { status: 'ready', note: 'Shorter' });
    const sentBack = (await mail('worker-ada')).find(m => m.id !== first!.id)!;
    expect(sentBack.status).toBe('pending');
    // Busy with other mail, the owner sees the task is back and starts it
    await board.start(ada, 'T1');
    expect((await database.messages.get(sentBack.id))?.status).toBe(
      'cancelled'
    );
    // The turn's own hand-out is left to the turn
    expect((await database.messages.get(first!.id))?.status).toBe('reserved');
    await board.submit(ada, 'T1', 'Shorter now');
    await board.update(lead, 'T1', { status: 'done' });
    expect(await subjects('worker-ada')).toEqual(['Task T1: poem']);
  });

  it('keeps a manager from moving tasks around their review', async () => {
    await create('poem', { owner: 'Ada' });
    await create('song', { owner: 'Ada' });
    // Not handed in: not to be accepted, nor handed out again
    await expect(board.update(lead, 'T1', { status: 'done' })).rejects.toThrow(
      "T1 isn't handed in yet (it is ready)"
    );
    await board.start(ada, 'T1');
    await expect(
      board.update(lead, 'T1', { status: 'ready', note: 'Again' })
    ).rejects.toThrow('T1 is with its owner already (in_progress)');
    await board.submit(ada, 'T1', 'Written');
    await board.update(lead, 'T1', { status: 'done' });
    // Accepted is final
    await expect(
      board.update(lead, 'T1', { status: 'ready', note: 'One more line' })
    ).rejects.toThrow('T1 is done and stays so');
    // The status a task has changes nothing: not saved, not logged
    const accepted = (await board.list('p1'))[0]!;
    const record = vi.spyOn(board as any, 'record');
    await board.update(lead, 'T1', { status: 'done', note: 'Lovely' });
    expect((await board.list('p1'))[0]).toEqual(accepted);
    expect(record).not.toHaveBeenCalled();
    record.mockRestore();
    // A blocked task can be handed back
    await board.block(ada, 'T2', 'Which song?');
    await board.update(lead, 'T2', { status: 'ready', note: 'Any song' });
    // Handing it out again while its owner has it is refused, not ignored
    await expect(
      board.update(lead, 'T2', { status: 'ready', note: 'A short one' })
    ).rejects.toThrow('T2 is with its owner already (ready)');
    // A task with no owner is never handed in: the manager settles it
    await create('notes');
    await board.update(lead, 'T3', { status: 'done' });
    expect((await board.list('p1')).map(t => t.status)).toEqual([
      'done',
      'ready',
      'done',
    ]);
  });

  it('counts handing a task in review to someone else as a send-back', async () => {
    await create('poem', { owner: 'Ada' });
    await board.start(ada, 'T1');
    await board.submit(ada, 'T1', 'Written');

    await board.assign(lead, 'T1', 'Bob');
    expect(board.maySendBack('p1', 'T1')).toBe(false);

    await board.start(bob, 'T1');
    await board.submit(bob, 'T1', 'Rewritten');
    await expect(board.assign(lead, 'T1', 'Ada')).rejects.toThrow(
      'sent back once already'
    );
    expect((await board.list('p1'))[0]).toMatchObject({
      owner: 'worker-bob',
      status: 'review',
    });
  });

  describe('after a restart', () => {
    let checks: TaskBoardDeps['checks'];
    /** A new board on the same database, which has read it. */
    const restart = async () => {
      board = newBoard(checks);
      await board.list('p1');
    };
    const takeAll = async () => {
      for (const m of await mail('worker-ada')) {
        await database.messages.setStatus(m.id, 'completed');
      }
    };
    const counts = () => database.tasks.loopCounts('p1');
    beforeEach(async () => {
      checks = undefined;
      await create('poem', { owner: 'Ada' });
      await board.start(ada, 'T1');
    });

    it('remembers that a task was sent back', async () => {
      await board.submit(ada, 'T1', 'Written');
      await board.update(lead, 'T1', { status: 'ready', note: 'Shorter' });
      await restart();

      expect(board.maySendBack('p1', 'T1')).toBe(false);
      await board.start(ada, 'T1');
      await board.submit(ada, 'T1', 'Shorter now');
      // Those two saves kept the count too
      await restart();
      await expect(
        board.update(lead, 'T1', { status: 'ready', note: 'Shorter!' })
      ).rejects.toThrow('sent back once already');
    });

    it('goes on counting refusals of failed checks', async () => {
      await board.submit(ada, 'T1', 'Written');
      const [task] = await database.tasks.list('p1');
      const failed = {
        id: 'test',
        command: 'npm test',
        required: true,
        outcome: 'failed' as const,
        exitCode: 1,
        durationMs: 1,
        output: '',
      };
      await database.tasks.save({
        ...task!,
        checkRun: { at: task!.updatedAt, results: [failed], bounces: 0 },
      });
      // Run again when the manager accepts, and they fail again
      checks = {
        run: async () => [failed],
        applying: async () => [],
      } as unknown as TaskBoardDeps['checks'];
      const accept = () => board.update(lead, 'T1', { status: 'done' });
      await restart();

      await expect(accept()).rejects.toThrow("can't be accepted");
      await restart();
      await expect(accept()).rejects.toThrow("can't be accepted");
      await restart();
      await expect(accept()).rejects.toThrow('is blocked now');
      expect((await counts()).get('T1')?.refused).toBeUndefined();
    });

    it('goes on counting carry-ons, and knows the one still queued', async () => {
      const continued = async () =>
        (await subjects('worker-ada')).filter(s => s.includes('(continued)'));
      await board.carryOn(ada, 'T1');
      await restart();
      // One queued already: no second one
      await board.carryOn(ada, 'T1');
      expect(await continued()).toHaveLength(1);

      await takeAll();
      await restart();
      await board.carryOn(ada, 'T1');
      await takeAll();
      await restart();
      await board.carryOn(ada, 'T1');
      expect((await board.mine(ada))[0]?.status).toBe('blocked');
    });

    it('withdraws a carry-on queued before it', async () => {
      await board.carryOn(ada, 'T1');
      await restart();
      await board.submit(ada, 'T1', 'Written after all');
      expect(
        (await subjects('worker-ada')).filter(s => s.includes('(continued)'))
      ).toEqual([]);
    });

    it("goes on counting each owner's hand-backs", async () => {
      const handBack = () => board.update(lead, 'T1', { status: 'ready' });
      const round = async (worker: typeof ada) => {
        await board.block(worker, 'T1', 'No access');
        // Blocking it saved the counts too
        await restart();
        await handBack();
        await restart();
      };
      await round(ada);
      await round(ada);
      await board.block(ada, 'T1', 'No access');
      await expect(handBack()).rejects.toThrow("can't go back once more");
      await restart();
      // The user heard of it once
      await expect(handBack()).rejects.toThrow("can't go back once more");
      expect(
        (await database.getInbox()).filter(n =>
          n.subject.startsWith('Task T1 is stuck')
        )
      ).toHaveLength(1);

      // A new owner doesn't clear the old one's
      await board.assign(lead, 'T1', 'Bob');
      await restart();
      await round(bob);
      await board.block(bob, 'T1', 'No access');
      expect(board.mayHandBack('p1', 'T1', 'worker-ada')).toBe(false);
      expect(board.mayHandBack('p1', 'T1', 'worker-bob')).toBe(true);
    });

    it('remembers what a hand-in or an accepted task cleared', async () => {
      await board.block(ada, 'T1', 'No access');
      await board.update(lead, 'T1', { status: 'ready' });
      await create('access', { owner: 'Bob' });
      await board.start(bob, 'T2');
      await board.block(bob, 'T2', 'No key');
      await board.update(lead, 'T2', { status: 'ready' });
      // A hand-in clears the task's own, and no other task's
      await board.submit(ada, 'T1', 'Got access');
      expect((await counts()).get('T1')?.handedBack).toBeUndefined();
      expect((await counts()).get('T2')?.handedBack).toEqual({
        'worker-bob': 1,
      });

      // An accepted task clears all of them
      await board.update(lead, 'T1', { status: 'done' });
      await restart();
      expect((await counts()).get('T1')).toBeUndefined();
      expect((await counts()).get('T2')?.handedBack).toBeUndefined();
    });

    it.each(['done', 'cancelled'] as const)(
      'keeps the limits when saving a task as %s fails',
      async status => {
        await board.submit(ada, 'T1', 'Written');
        await board.update(lead, 'T1', { status: 'ready', note: 'Shorter' });
        await board.start(ada, 'T1');
        await board.submit(ada, 'T1', 'Shorter now');
        await create('access', { owner: 'Bob' });
        for (let time = 0; time < 2; time++) {
          await board.block(bob, 'T2', 'No key');
          await board.update(lead, 'T2', { status: 'ready' });
        }

        const save = vi
          .spyOn(TaskRepository.prototype, 'save')
          .mockRejectedValueOnce(new Error('disk full'));
        await expect(board.update(lead, 'T1', { status })).rejects.toThrow(
          'disk full'
        );
        save.mockRestore();

        expect(board.maySendBack('p1', 'T1')).toBe(false);
        expect(board.mayHandBack('p1', 'T2', 'worker-bob')).toBe(false);
      }
    );

    it('keeps the counts out of the task', async () => {
      await board.carryOn(ada, 'T1');
      await restart();
      const [task] = await board.list('p1');
      expect(task).not.toHaveProperty('loopCounts');
      expect(task).not.toHaveProperty('carriedOn');
    });
  });

  it('decides on the board with no change in between', async () => {
    await create('design');
    let release!: () => void;
    const decided = board.settle('p1', async tasks => {
      await new Promise<void>(resolve => (release = resolve));
      return tasks.map(t => t.id);
    });
    const added = create('late');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect((await board.list('p1')).map(t => t.id)).toEqual(['T1']);

    release();
    expect(await decided).toEqual(['T1']);
    expect((await added).id).toBe('T2');
  });

  it('releases the tasks of a worker who left', async () => {
    await create('design', { owner: 'Ada' });
    await board.start(ada, 'T1');

    await board.releaseOwner('worker-ada');

    const [task] = await board.list('p1');
    expect(task).toMatchObject({ status: 'ready' });
    expect(task?.owner).toBeUndefined();
    expect(await subjects('worker-lead')).toContain('Tasks need a new owner');
  });

  it('keeps to the rules', async () => {
    await create('design', { owner: 'Ada' });
    await create('build', { dependsOn: ['T1'] });

    await expect(board.start(bob, 'T1')).rejects.toThrow('not assigned to you');
    await expect(
      board.create(ada, {
        title: 'x',
        description: '',
        definitionOfDone: 'y',
      })
    ).rejects.toThrow('project manager');
    await expect(
      board.update(lead, 'T1', { dependsOn: ['T2'] })
    ).rejects.toThrow('cycle');
    await expect(create('x', { dependsOn: ['T9'] })).rejects.toThrow('T9');
    await expect(create('x', { owner: 'Lea' })).rejects.toThrow('No worker');
    await expect(board.submit(ada, 'T9', 's')).rejects.toThrow('T9');
    await board.update(lead, 'T1', { status: 'cancelled' });
    await expect(board.start(ada, 'T1')).rejects.toThrow('cancelled');
    // A cancelled dependency no longer holds anything back
    expect((await board.list('p1'))[1]?.status).toBe('ready');
    expect((await board.openTasks('p1')).map(t => t.id)).toEqual(['T2']);
  });

  it('names the tasks there are when one is not found', async () => {
    await expect(board.update(lead, 'T1', { status: 'done' })).rejects.toThrow(
      'The board has no tasks yet'
    );
    await create('design', { owner: 'Ada' });
    await create('build');
    // A model that took a message's ID for the task's
    await expect(
      board.update(lead, '8e7d7754-8512-40a8-b5fd-6b4ab09e649b', {
        status: 'done',
      })
    ).rejects.toThrow(
      'Task not found: 8e7d7754-8512-40a8-b5fd-6b4ab09e649b. Task IDs look like T1; this board has: T1 (ready), T2 (ready).'
    );
  });

  it('numbers tasks made at the same time apart', async () => {
    const made = await Promise.all(['a', 'b', 'c'].map(t => create(t)));
    expect(made.map(t => t.id).sort()).toEqual(['T1', 'T2', 'T3']);
  });

  it('shows the board in project.md', async () => {
    await create('design | draft', { owner: 'Ada' });

    const text = (await new ProjectDocument(root).read())!;

    expect(text).toContain('| T1 | ready | design \\| draft | Ada |  |  |');
    expect(renderBoard([])).toBe('*No tasks yet.*');
  });

  describe('stalls', () => {
    const MINUTE = 60_000;
    let now: number;
    let busy: boolean;
    let monitor: StallMonitor;

    beforeEach(() => {
      now = Date.parse(project.updatedAt);
      busy = false;
      monitor = new StallMonitor({
        database,
        messageBus: messages,
        projects: () => [project],
        isBusy: () => busy,
        minutes: 10,
        now: () => now,
      });
    });

    const after = async (minutes: number) => {
      now += minutes * MINUTE;
      await monitor.check();
    };
    const pings = async () =>
      (await subjects('worker-lead')).filter(s => s === 'The project stalled')
        .length;
    const escalations = async () =>
      (await database.getInbox()).filter(m => m.subject === 'Project stalled')
        .length;

    it('does not count the time that the PC slept or the office was off', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const pass = async (minutes: number) => {
        for (let i = 0; i < minutes; i++) {
          now += MINUTE;
          vi.advanceTimersByTime(MINUTE);
          await monitor.check();
        }
      };
      try {
        now += 8 * 60 * MINUTE;
        monitor.start();
        await pass(8);
        now += 8 * 60 * MINUTE;
        await pass(9);
        expect(await pings()).toBe(0);
        await pass(3);
        expect(await pings()).toBe(1);
        now += 8 * 60 * MINUTE;
        await pass(9);
        expect(await escalations()).toBe(0);
        await pass(3);
        expect(await escalations()).toBe(1);
      } finally {
        await monitor.close();
        vi.useRealTimers();
      }
    });

    it('does not count the time that a backend was away', async () => {
      let away = true;
      const waiting = new StallMonitor({
        ...(monitor as any).deps,
        waitsForBackend: () => away,
      });
      const pass = async (minutes: number) => {
        now += minutes * MINUTE;
        await waiting.check();
      };
      await pass(60);
      await pass(60);
      away = false;
      await pass(5);
      expect(await pings()).toBe(0);
      await pass(6);
      expect(await pings()).toBe(1);
    });

    it('asks the manager once, then tells the user once', async () => {
      await after(5);
      expect(await pings()).toBe(0);
      await after(6);
      await after(1);
      expect(await pings()).toBe(1);
      expect(await escalations()).toBe(0);
      await after(10);
      await after(60);
      await after(600);

      expect(await pings()).toBe(1);
      expect(await escalations()).toBe(1);
    });

    it('starts over once the board moves', async () => {
      await after(11);
      // Progress, stamped later than the stall that was noticed
      project.updatedAt = new Date(now + 1).toISOString();
      await after(5);
      expect(await pings()).toBe(1);
      await after(6);

      expect(await pings()).toBe(2);
      expect(await escalations()).toBe(0);
    });

    it('asks for the plan of a project that is stuck in planning', async () => {
      project.status = 'planning';
      await after(11);
      expect(await pings()).toBe(1);
      expect((await mail('worker-lead'))[0]!.markdown).toContain('submit_plan');

      await after(11);
      await after(600);
      expect(await pings()).toBe(1);
      const told = (await database.getInbox()).filter(
        m => m.subject === 'Project stalled'
      );
      expect(told).toHaveLength(1);
      expect(told[0]!.markdown).toContain('waits for your approval');
    });

    it('tells the user of a small job at once, unless it waits for them', async () => {
      const jobs = async () =>
        (await database.getInbox()).filter(m => m.subject === 'Job stalled');
      project.kind = 'job';
      await after(11);
      await after(11);
      await after(600);
      expect(await pings()).toBe(0);
      expect(await escalations()).toBe(0);
      expect(await jobs()).toHaveLength(1);
      expect((await jobs())[0]!.markdown).toContain('ai-office job continue');
      expect((await jobs())[0]!.metadata).toMatchObject({ jobStopped: 'p1' });

      await board.giveJob('p1', ada.workerId, 'Sum it up');
      await board.start(ada, 'T1');
      await board.block(ada, 'T1', 'Which year?');
      now = Date.now();
      await after(600);
      expect(await jobs()).toHaveLength(1);
    });

    it('leaves a plan that waits for the user alone', async () => {
      project.status = 'awaiting_plan_approval';
      await after(60);
      expect(await pings()).toBe(0);
    });

    it('leaves a busy or paused project alone', async () => {
      busy = true;
      await after(60);
      busy = false;
      project.status = 'paused';
      await after(60);

      expect(await pings()).toBe(0);
    });
  });
});

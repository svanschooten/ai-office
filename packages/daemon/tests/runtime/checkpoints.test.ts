import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Checkpoint } from '@svanschooten/ai-office-core/checkpoints';
import type { EventInput } from '@svanschooten/ai-office-core/events';
import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';
import type { Project } from '@svanschooten/ai-office-core/types';
import { MessageService } from '../../src/runtime/message-service';
import { StallMonitor } from '../../src/runtime/stall-monitor';
import { TaskBoardService } from '../../src/runtime/task-board';
import { canGoOn, holds, toPlaceNow } from '../../src/runtime/tasks/holds';
import { OfficeDatabase } from '../../src/store/office-database';

describe('which tasks wait', () => {
  const at = (id: string, extra: Partial<Checkpoint> = {}): Checkpoint => ({
    id,
    projectId: 'p1',
    kind: 'own',
    text: id,
    approval: true,
    status: 'placed',
    after: [],
    meanwhile: [],
    rounds: 0,
    createdAt: '',
    ...extra,
  });
  const task = (id: string, dependsOn: string[] = [], status = 'todo') =>
    ({ id, dependsOn, status }) as never;
  const held = (checkpoints: Checkpoint[], tasks: never[]) =>
    Object.fromEntries(holds(checkpoints, tasks));

  it('holds all but what the checkpoint needs', () => {
    const tasks = [task('T1'), task('T2', ['T1']), task('T3'), task('T4')];
    expect(held([at('C1', { after: ['T2'] })], tasks)).toEqual({
      T3: ['C1'],
      T4: ['C1'],
    });
    expect(
      held([at('C1', { after: ['T2'], meanwhile: ['T4'] })], tasks)
    ).toEqual({ T3: ['C1'] });
  });

  it('holds everything while nobody said where it is', () => {
    const tasks = [task('T1'), task('T2', [], 'done')];
    expect(held([at('C1', { status: 'open' })], tasks)).toEqual({
      T1: ['C1'],
    });
  });

  it('holds nothing for a later one before its turn', () => {
    const tasks = [task('T1'), task('T2')];
    const later = at('C2', { status: 'open' });
    const next = (...all: Checkpoint[]) => toPlaceNow(all).map(c => c.id);
    expect(held([at('C1', { after: ['T1'] }), later], tasks)).toEqual({
      T2: ['C1'],
    });
    expect(next(at('C1', { status: 'waiting' }), later)).toEqual([]);
    expect(next(at('C1', { status: 'open' }), later)).toEqual(['C1']);
    expect(next(at('C1', { status: 'passed' }), later)).toEqual(['C2']);
    expect(next(at('C1', { approval: false }), later)).toEqual(['C2']);
    expect(next(at('C1', { kind: 'cost', status: 'open' }), later)).toEqual([
      'C2',
    ]);
    // Placing the later one doesn't get around the first
    expect(
      held([at('C1', { status: 'open' }), at('C2', { after: ['T2'] })], tasks)
    ).toMatchObject({ T1: ['C1', 'C2'], T2: ['C1'] });
    // Milestones have no end: one answer, and the next has its turn as well
    const milestones = at('C1', { kind: 'milestones', status: 'open' });
    expect(next(milestones, later)).toEqual(['C1']);
    expect(next({ ...milestones, rounds: 1 }, later)).toEqual(['C1', 'C2']);
  });

  it('knows what can go on while it waits', () => {
    const checkpoints = [
      at('C1', { status: 'waiting', after: ['T1'], meanwhile: ['T3', 'T4'] }),
    ];
    const tasks = [
      task('T1', [], 'done'),
      task('T2'),
      task('T3'),
      // May go on, but builds on one that waits
      task('T4', ['T2']),
      task('T5', [], 'in_progress'),
    ];
    expect(
      canGoOn(checkpoints, tasks).map(t => (t as { id: string }).id)
    ).toEqual(['T3', 'T5']);
  });

  it('holds nothing once passed, or when it only notifies', () => {
    const tasks = [task('T1')];
    const none = [
      at('C1', { status: 'passed' }),
      at('C2', { status: 'open', approval: false }),
      at('C3', { status: 'open', kind: 'result' }),
      at('C4', { status: 'open', kind: 'cost' }),
    ];
    expect(held(none, tasks)).toEqual({});
    expect(
      held([at('C1', { status: 'waiting', kind: 'cost' })], tasks)
    ).toEqual({ T1: ['C1'] });
  });

  it('puts one that is part of another first, whatever its number', () => {
    const tasks = [task('T1'), task('T2', ['T1']), task('T3')];
    expect(
      held([at('C1', { after: ['T2'] }), at('C2', { after: ['T1'] })], tasks)
    ).toEqual({ T2: ['C2'], T3: ['C2', 'C1'] });
  });

  it('never has two wait for each other', () => {
    const tasks = [task('T1'), task('T2')];
    // Neither is part of the other: the lowest number first
    expect(
      held([at('C1', { after: ['T1'] }), at('C2', { after: ['T2'] })], tasks)
    ).toEqual({ T2: ['C1'] });
    expect(
      held([at('C1', { after: ['T1'] }), at('C2', { after: ['T1'] })], tasks)
    ).toEqual({ T2: ['C1', 'C2'] });
  });

  it('always leaves something to do, however they overlap', () => {
    // Every pair of non-empty sets of four tasks, in a chain and apart
    const names = ['T1', 'T2', 'T3', 'T4'];
    const sets = Array.from({ length: 15 }, (_, bits) =>
      names.filter((_name, i) => ((bits + 1) >> i) & 1)
    );
    const boards = [
      names.map(id => task(id)),
      [task('T1'), task('T2', ['T1']), task('T3', ['T1']), task('T4', ['T2'])],
    ];
    for (const tasks of boards) {
      for (const a of sets) {
        for (const b of sets) {
          const found = held(
            [at('C1', { after: a }), at('C2', { after: b })],
            tasks
          );
          const free = names.filter(id => found[id] === undefined);
          // One of the two can be reached: all it needs is free
          expect([a, b].some(set => set.every(id => free.includes(id)))).toBe(
            true
          );
        }
      }
    }
  });
});

describe('checkpoints on the board', () => {
  let database: OfficeDatabase;
  let messages: MessageService;
  let board: TaskBoardService;
  let project: Project;
  let root: string;
  let events: EventInput[];

  const lead = { workerId: 'worker-lead', projectId: 'p1' };
  const ada = { workerId: 'worker-ada', projectId: 'p1' };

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

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-checkpoints-'));
    database = new OfficeDatabase(':memory:');
    await database.initializeSchema();
    messages = new MessageService({
      database: database.db,
      workers: database.workers,
    });
    const now = new Date().toISOString();
    project = {
      id: 'p1',
      name: 'Shop',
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
    events = [];
    board = new TaskBoardService({
      database,
      messageBus: messages,
      events: {
        emit: async input => {
          events.push(input as EventInput);
          return input as never;
        },
      },
      project: id => (id === 'p1' ? project : undefined),
      maxProposed: () => 2,
    });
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
      owner: 'Ada',
      ...extra,
    });
  const finish = async (id: string) => {
    await board.start(ada, id);
    await board.submit(ada, id, 'Done');
    await board.update(lead, id, { status: 'done' });
  };
  const statuses = async () =>
    Object.fromEntries((await board.list('p1')).map(t => [t.id, t.status]));
  const mail = async (id: string) =>
    (await database.messages.mailbox(id as never)).filter(
      m => m.status !== 'cancelled'
    );
  /** It has the newest first. */
  const toLead = async () => (await mail('worker:worker-lead'))[0]!;
  const get = async (id: string) =>
    (await board.checkpoints.list('p1')).find(c => c.id === id)!;
  const checkpoints = {
    add: (kind: string, extra: object = {}) =>
      board.checkpoints.add('p1', { kind, ...extra } as never),
    place: (id: string, after: string[], meanwhile: string[] = []) =>
      board.checkpoints.place(lead, id, after, meanwhile),
    follow: (id: string, other: string, after: string[] = []) =>
      board.checkpoints.place(lead, id, after, [], other),
    /** With the project, before the work began. */
    atStart: async (...all: [kind: string, extra?: object][]) => {
      project.status = 'planning';
      for (const [kind, extra] of all) await checkpoints.add(kind, extra);
      project.status = 'executing';
    },
  };

  it('hands nothing out before the manager placed it, and holds the rest', async () => {
    await checkpoints.add('design');
    await create('design');
    await create('build', { dependsOn: ['T1'] });
    await create('logo');
    expect(await statuses()).toEqual({ T1: 'todo', T2: 'todo', T3: 'todo' });
    expect(await mail('worker:worker-ada')).toEqual([]);
    expect(await board.checkpoints.noteOn('p1', 'T1')).toContain(
      'No task is handed out before that'
    );
    expect(await board.checkpoints.overdue('p1')).toContain('C1');

    const placed = await checkpoints.place('c1', ['T1']);
    expect(placed).toMatchObject({ status: 'placed', holds: ['T2', 'T3'] });
    expect(await statuses()).toEqual({ T1: 'ready', T2: 'todo', T3: 'todo' });
    expect(await board.checkpoints.overdue('p1')).toBeUndefined();
    expect(await board.checkpoints.noteOn('p1', 'T3')).toContain(
      'T3 waits: it is handed out once the user has approved checkpoint C1'
    );
    // Those made later wait too
    await create('texts');
    expect((await statuses())['T4']).toBe('todo');
  });

  it('is reached with its last task, and goes on when approved', async () => {
    await checkpoints.add('design');
    await create('design');
    await create('build', { dependsOn: ['T1'] });
    await checkpoints.place('C1', ['T1']);
    await expect(board.checkpoints.approve('p1', 'C1')).rejects.toThrow(
      "isn't reached yet"
    );
    await finish('T1');
    expect(await get('C1')).toMatchObject({ status: 'waiting', holds: ['T2'] });
    expect((await statuses())['T2']).toBe('todo');
    expect(await board.checkpoints.waiting('p1')).toContain('C1');

    await board.checkpoints.approve('p1', 'C1');
    expect(await get('C1')).toMatchObject({ status: 'passed', holds: [] });
    expect((await statuses())['T2']).toBe('ready');
    expect((await toLead()).subject).toBe('The user approved checkpoint C1');
    await expect(board.checkpoints.approve('p1', 'C1')).rejects.toThrow(
      'answered already'
    );
    expect(
      events
        .filter(e => e.type === 'project.checkpoint')
        .map(e => (e.data as { what: string }).what)
    ).toEqual(['added', 'reached', 'approved']);
  });

  it('lets the work for the first start, and asks for the second after it', async () => {
    await checkpoints.atStart(['design'], ['own', { text: 'the outline' }]);
    const brief = await board.checkpoints.brief('p1');
    expect(brief).toContain('Say for C1 which tasks');
    expect(brief).toContain('If C2 comes earlier in the work');
    await create('design');
    await create('outline');
    await checkpoints.place('C1', ['T1']);
    expect(await statuses()).toEqual({ T1: 'ready', T2: 'todo' });
    expect(await board.checkpoints.overdue('p1')).toBeUndefined();
    expect(await board.checkpoints.noteOn('p1', 'T2')).toContain('T2 waits');
    await finish('T1');
    await board.checkpoints.approve('p1', 'C1');
    // Now it is the turn of the second
    expect((await toLead()).markdown).toContain('C2 ("the outline")');
    expect(await get('C2')).toMatchObject({ status: 'open', holds: ['T2'] });
    expect(await board.checkpoints.overdue('p1')).toContain('C2');
    await checkpoints.place('C2', ['T2']);
    expect((await statuses())['T2']).toBe('ready');
  });

  describe('one that you add while the work runs', () => {
    beforeEach(async () => {
      await checkpoints.atStart(['own', { text: 'before the release' }]);
      await create('design');
      await create('pages');
      await create('release notes');
      await checkpoints.place('C1', ['T2', 'T3']);
      await checkpoints.add('own', { text: 'before the pages are built' });
    });

    it('holds the work until the manager says where it is', async () => {
      const waits = { T1: 'todo', T2: 'todo', T3: 'todo' };
      expect(await statuses()).toEqual(waits);
      const told = (await toLead()).markdown;
      expect(told).toContain('Say for C2 which tasks');
      expect(told).toContain('If C2 only comes after C1');
      expect(await board.checkpoints.overdue('p1')).toContain('comes_after');
      // It goes first, though its number is higher and T2 doesn't need T1
      await checkpoints.place('C2', ['T1']);
      expect(await statuses()).toEqual({ ...waits, T1: 'ready' });
      expect(await get('C2')).toMatchObject({ holds: ['T2', 'T3'] });
      await finish('T1');
      expect((await statuses())['T2']).toBe('todo');
      await board.checkpoints.approve('p1', 'C2');
      expect(await statuses()).toMatchObject({ T2: 'ready', T3: 'ready' });
    });

    it('lets the work go on when it comes later, and is asked for then', async () => {
      await expect(checkpoints.follow('C2', 'C2')).rejects.toThrow('after C1');
      await expect(checkpoints.follow('C1', 'C2')).rejects.toThrow(
        'named already'
      );
      expect(await checkpoints.follow('C2', 'c1')).toMatchObject({
        status: 'open',
        comesAfter: 'C1',
        holds: [],
      });
      expect(await statuses()).toMatchObject({ T2: 'ready', T3: 'ready' });
      expect(await board.checkpoints.overdue('p1')).toBeUndefined();
      await finish('T2');
      await finish('T3');
      await board.checkpoints.approve('p1', 'C1');
      expect((await toLead()).markdown).toContain('The next one is C2');
      expect((await get('C2')).comesAfter).toBeUndefined();
      expect(await get('C2')).toMatchObject({ holds: ['T1'] });
      // There is none left to come after
      await expect(checkpoints.follow('C2', 'C1')).rejects.toThrow(
        "name its tasks in 'after'"
      );
    });

    it('can name its tasks at the same time', async () => {
      await create('publish');
      expect(await checkpoints.follow('C2', 'C1', ['T4'])).toMatchObject({
        status: 'placed',
        comesAfter: 'C1',
      });
      expect(await statuses()).toMatchObject({ T2: 'ready', T4: 'todo' });
    });

    it('goes first again when you say where it is, or when it comes', async () => {
      await checkpoints.follow('C2', 'C1');
      await board.checkpoints.edit('p1', 'C2', { text: 'before the texts' });
      expect(await statuses()).toMatchObject({ T2: 'todo', T3: 'todo' });
      expect((await toLead()).subject).toContain('C2 is next');
      await checkpoints.follow('C2', 'C1');
      const placed = await board.checkpoints.edit('p1', 'C2', {
        after: ['T1'],
      });
      expect(placed.comesAfter).toBeUndefined();
      expect(await statuses()).toMatchObject({ T1: 'ready', T2: 'todo' });
    });

    it('holds from when it asks for your approval', async () => {
      await board.checkpoints.edit('p1', 'C2', { approval: false });
      expect((await statuses())['T2']).toBe('ready');
      await board.checkpoints.edit('p1', 'C2', { approval: true });
      expect((await statuses())['T2']).toBe('todo');
      // The newest goes first
      await checkpoints.add('design');
      await checkpoints.follow('C3', 'C2');
      await checkpoints.place('C2', ['T1']);
      expect((await statuses())['T1']).toBe('ready');
      expect((await statuses())['T2']).toBe('todo');
    });
  });

  it('asks for the second when you drop the first', async () => {
    await checkpoints.atStart(['design'], ['own', { text: 'the outline' }]);
    await create('one');
    await checkpoints.place('C1', ['T1']);
    await board.checkpoints.drop('p1', 'C1');
    expect((await toLead()).subject).toContain('Checkpoint C2 is next');
    expect((await toLead()).markdown).toContain('checkpoint_place');
  });

  it('shows what came along as its work builds on it', async () => {
    await checkpoints.add('design');
    await create('design');
    await create('build');
    await checkpoints.place('C1', ['T1']);
    expect((await get('C1')).needs).toEqual([]);
    await board.update(lead, 'T1', { dependsOn: ['T2'] });
    expect(await get('C1')).toMatchObject({ needs: ['T2'], holds: [] });
  });

  it('refuses an answer to what was there before', async () => {
    await checkpoints.add('design');
    await create('design');
    await checkpoints.place('C1', ['T1']);
    await finish('T1');
    const { reachedAt } = await get('C1');
    await board.checkpoints.askForChange('p1', 'C1', 'Blue', reachedAt);
    await board.assign(lead, 'T2', 'Ada');
    await new Promise(resolve => setTimeout(resolve, 2));
    await finish('T2');
    for (const answer of [
      () => board.checkpoints.approve('p1', 'C1', reachedAt),
      () => board.checkpoints.askForChange('p1', 'C1', 'Red', reachedAt),
      () => board.checkpoints.waitingAt('p1', 'C1', reachedAt),
    ]) {
      await expect(answer()).rejects.toThrow('reached again');
    }
    await board.checkpoints.approve('p1', 'C1', (await get('C1')).reachedAt);
    expect(await get('C1')).toMatchObject({ status: 'passed' });
  });

  it('shows the result again when there was work after it', async () => {
    await checkpoints.add('result');
    await create('all');
    await finish('T1');
    await board.checkpoints.atTheEnd('p1');
    await create('one more');
    expect(await get('C1')).toMatchObject({ status: 'open' });
    await finish('T2');
    expect(await board.checkpoints.atTheEnd('p1')).toContain('C1');
    await board.checkpoints.approve('p1', 'C1');
    expect(await board.checkpoints.resultApproved('p1')).toBe(true);
    await create('and another');
    expect(await board.checkpoints.resultApproved('p1')).toBe(false);
    expect(
      events
        .filter(e => e.type === 'project.checkpoint')
        .map(e => (e.data as { what: string }).what)
    ).toEqual([
      'added',
      'reached',
      'reopened',
      'reached',
      'approved',
      'reopened',
    ]);
  });

  it('comes again after a change you asked for', async () => {
    await checkpoints.add('own', { text: 'the first page' });
    await create('page');
    await create('more');
    await checkpoints.place('C1', ['T1']);
    await finish('T1');
    const { checkpoint, taskId } = await board.checkpoints.askForChange(
      'p1',
      'C1',
      'Make it blue'
    );
    expect(taskId).toBe('T3');
    expect(checkpoint).toMatchObject({
      status: 'placed',
      after: ['T1', 'T3'],
      holds: ['T2'],
    });
    expect((await toLead()).markdown).toContain('Make it blue');
    await board.assign(lead, 'T3', 'Ada');
    await finish('T3');
    expect(await get('C1')).toMatchObject({ status: 'waiting' });
    expect((await statuses())['T2']).toBe('todo');
  });

  it('can be made stricter by the manager, and not looser', async () => {
    await checkpoints.add('design');
    await create('design');
    await create('build');
    await create('logo');
    await checkpoints.place('C1', ['T1'], ['T3']);
    expect((await statuses())['T3']).toBe('ready');
    await expect(checkpoints.place('C1', ['T1'], ['T2', 'T3'])).rejects.toThrow(
      "T2 can't go on any more"
    );
    const placed = await checkpoints.place('C1', ['T2']);
    expect(placed).toMatchObject({ after: ['T1', 'T2'], meanwhile: [] });
    // It was handed out and not started
    expect((await statuses())['T3']).toBe('todo');
    await expect(checkpoints.place('C1', ['T9'])).rejects.toThrow('T9');
    await expect(
      board.checkpoints.place(ada, 'C1', ['T1'], [])
    ).rejects.toThrow('project manager');
  });

  it('refuses one for cancelled tasks only, or that contradicts itself', async () => {
    await checkpoints.add('design');
    await create('design');
    await create('build', { dependsOn: ['T1'] });
    await expect(checkpoints.place('C1', [])).rejects.toThrow('Name the tasks');
    await expect(checkpoints.place('C1', ['T2'], ['T1'])).rejects.toThrow(
      'T1 must be finished for C1'
    );
    await board.update(lead, 'T1', { status: 'cancelled' });
    await expect(checkpoints.place('C1', ['T1'])).rejects.toThrow('cancelled');
  });

  it('leaves a started task alone, and takes back one that was not', async () => {
    await create('first');
    await create('second');
    await board.start(ada, 'T1');
    await checkpoints.add('design');
    expect(await statuses()).toEqual({ T1: 'in_progress', T2: 'todo' });
    expect((await toLead()).subject).toBe('A new checkpoint: C1');
    await board.checkpoints.drop('p1', 'C1');
    expect((await statuses())['T2']).toBe('ready');
    expect(await board.checkpoints.list('p1')).toEqual([]);
    // Its number is not used again
    expect((await checkpoints.add('design')).id).toBe('C2');
  });

  it('asks for the next milestone after each, until the work is done', async () => {
    await checkpoints.add('milestones');
    await create('one');
    await create('two');
    await checkpoints.place('C1', ['T1']);
    await finish('T1');
    await board.checkpoints.approve('p1', 'C1');
    expect(await get('C1')).toMatchObject({
      status: 'open',
      after: [],
      rounds: 1,
    });
    expect((await toLead()).subject).toContain('the next one');
    expect((await statuses())['T2']).toBe('todo');
    await checkpoints.place('C1', ['T2']);
    await finish('T2');
    await board.checkpoints.approve('p1', 'C1');
    expect(await board.checkpoints.atTheEnd('p1')).toBeUndefined();
    expect(await get('C1')).toMatchObject({ status: 'passed' });
  });

  it('only tells you, without holding anything', async () => {
    await checkpoints.add('design', { approval: false });
    await create('design');
    await create('build');
    expect(await statuses()).toEqual({ T1: 'ready', T2: 'ready' });
    await checkpoints.place('C1', ['T1']);
    await finish('T1');
    expect(await get('C1')).toMatchObject({ status: 'passed' });
    expect(await board.checkpoints.waiting('p1')).toBeUndefined();
    expect((await mail('user')).map(m => m.metadata?.['notify'])).toEqual([
      { kind: 'checkpoints', text: 'Shop reached a checkpoint' },
    ]);
  });

  it('asks about the result, and what was never reached, at the end', async () => {
    await checkpoints.add('result');
    await create('all');
    await finish('T1');
    await checkpoints.add('own', { text: 'the texts' });
    const waits = await board.checkpoints.atTheEnd('p1');
    expect(waits).toContain('C1');
    expect(waits).toContain('C2 ("the texts")');
    await board.checkpoints.approve('p1', 'C2');
    await board.checkpoints.askForChange('p1', 'C1', 'Shorter');
    expect(await get('C1')).toMatchObject({ status: 'open' });
    await board.assign(lead, 'T2', 'Ada');
    await finish('T2');
    expect(await board.checkpoints.atTheEnd('p1')).toContain('C1');
    await board.checkpoints.approve('p1', 'C1');
    expect((await toLead()).markdown).toContain('project_complete');
    expect(await board.checkpoints.atTheEnd('p1')).toBeUndefined();
  });

  it('counts what the project cost', async () => {
    await checkpoints.add('cost', { amount: 5 });
    await create('one');
    await board.checkpoints.spent('p1', 4.99);
    expect((await statuses())['T1']).toBe('ready');
    await board.checkpoints.spent('p1', 5);
    expect(await get('C1')).toMatchObject({ status: 'waiting' });
    expect((await statuses())['T1']).toBe('todo');
    await board.checkpoints.approve('p1', 'C1');
    await board.checkpoints.spent('p1', 6);
    expect(await get('C1')).toMatchObject({ status: 'passed' });
    expect((await statuses())['T1']).toBe('ready');
  });

  it('is open again when you go back to before it', async () => {
    await checkpoints.add('design');
    await create('design');
    await checkpoints.place('C1', ['T1']);
    const point = { board: [{ id: 'T1', status: 'ready' }], id: 'S1' };
    await finish('T1');
    await board.checkpoints.approve('p1', 'C1');
    project.status = 'paused';
    await board.takeBack('p1', point as never);
    expect(await get('C1')).toMatchObject({ status: 'placed' });
  });

  it('lets you say it all yourself', async () => {
    await checkpoints.add('own', { text: 'a' });
    await create('one');
    await create('two');
    const edit = (changes: object) =>
      board.checkpoints.edit('p1', 'C1', changes);
    expect(await edit({ text: 'b', after: ['T2'] })).toMatchObject({
      text: 'b',
      status: 'placed',
      holds: ['T1'],
    });
    expect((await edit({ meanwhile: ['T1'] })).holds).toEqual([]);
    await expect(edit({ after: [] })).rejects.toThrow('must name a task');
    await expect(edit({ amount: 3 })).rejects.toThrow('amount of money');
    await finish('T2');
    expect(await get('C1')).toMatchObject({ status: 'waiting' });
    // No longer waiting for you: it goes on
    expect(await edit({ approval: false })).toMatchObject({ status: 'passed' });
    await expect(edit({ text: 'c' })).rejects.toThrow('behind you');
  });

  it('refuses the same one twice, and what makes no sense', async () => {
    await checkpoints.add('design');
    await expect(checkpoints.add('design')).rejects.toThrow('C1 is that');
    await expect(checkpoints.add('own')).rejects.toThrow('when it comes');
    await expect(checkpoints.add('cost')).rejects.toThrow('dollars');
    await expect(checkpoints.add('design', { amount: 1 })).rejects.toThrow(
      'amount of money'
    );
  });

  describe('proposed with the plan', () => {
    const propose = (...when: string[]) =>
      board.checkpoints.propose(
        lead,
        when.map(w => ({ when: w, reason: `why ${w}` }))
      );

    it('counts once you approved the plan', async () => {
      project.status = 'planning';
      await create('design');
      expect(await propose('design', 'the outline is ready')).toMatchObject([
        { id: 'C1', kind: 'design', status: 'proposed', reason: 'why design' },
        { id: 'C2', kind: 'own', text: 'the outline is ready', holds: [] },
      ]);
      expect(await board.checkpoints.toPlace('p1')).toBe(false);
      await expect(checkpoints.place('C1', ['T1'])).rejects.toThrow(
        'approved the plan'
      );
      // You drop one, and approve the plan with the other
      await board.checkpoints.drop('p1', 'C2');
      await board.checkpoints.planApproved('p1');
      project.status = 'executing';
      expect(await board.checkpoints.list('p1')).toMatchObject([
        { id: 'C1', status: 'open', holds: ['T1'] },
      ]);
      expect(await board.checkpoints.brief('p1')).toContain('C1');
    });

    it('replaces what it proposed before, and leaves yours alone', async () => {
      project.status = 'planning';
      await checkpoints.add('result');
      await propose('design', 'milestones');
      // Changed by you, so it is yours
      await board.checkpoints.edit('p1', 'C3', { approval: false });
      await propose('the outline is ready');
      expect(await board.checkpoints.list('p1')).toMatchObject([
        { id: 'C1', kind: 'result', status: 'open' },
        { id: 'C3', kind: 'milestones', status: 'open', approval: false },
        { id: 'C4', kind: 'own', status: 'proposed' },
      ]);
      await expect(propose('result')).rejects.toThrow('C1 is that');
      // Refused as a whole: what was there stays
      expect(await board.checkpoints.list('p1')).toHaveLength(3);
      expect(await propose()).toEqual([]);
      expect(await board.checkpoints.list('p1')).toHaveLength(2);
    });

    it('is limited by the setting, and by the project before it', async () => {
      project.status = 'planning';
      expect(board.checkpoints.proposeBrief('p1')).toContain('up to 2');
      await expect(propose('a', 'b', 'c')).rejects.toThrow('2 at most');
      project.maxCheckpoints = 3;
      expect(await propose('a', 'b', 'c')).toHaveLength(3);
      project.maxCheckpoints = 0;
      expect(board.checkpoints.mayPropose('p1')).toBe(0);
      expect(board.checkpoints.proposeBrief('p1')).toBe('');
      await expect(propose('a')).rejects.toThrow('no checkpoints');
    });

    it('is for the lead, and only while it plans', async () => {
      await expect(propose('design')).rejects.toThrow('with the plan');
      expect(board.checkpoints.mayPropose('p1')).toBe(0);
      project.status = 'planning';
      await expect(
        board.checkpoints.propose(ada, [{ when: 'design', reason: 'x' }])
      ).rejects.toThrow('project manager');
    });
  });

  it('is no stall while it waits for you, and is named when nobody placed it', async () => {
    await checkpoints.add('design');
    await create('design');
    let now = Date.now() + 60 * 60_000;
    const monitor = new StallMonitor({
      database,
      messageBus: messages,
      projects: () => [project],
      isBusy: () => false,
      waitsAtCheckpoint: id => board.checkpoints.onlyWaits(id),
      unplaced: id => board.checkpoints.overdue(id),
      minutes: 30,
      now: () => now,
    });
    await monitor.check();
    expect((await toLead()).markdown).toContain('checkpoint_place');
    now += 60 * 60_000;
    await monitor.check();
    expect((await mail('user'))[0]?.markdown).toContain(
      'ai-office checkpoint edit'
    );

    await checkpoints.place('C1', ['T1']);
    await finish('T1');
    const before = (await mail('worker:worker-lead')).length;
    now += 120 * 60_000;
    await monitor.check();
    expect((await mail('worker:worker-lead')).length).toBe(before);

    // With work that could go on, it is one all the same
    await create('meanwhile');
    await board.checkpoints.edit('p1', 'C1', { meanwhile: ['T2'] });
    now = Date.now() + 180 * 60_000;
    await monitor.check();
    expect((await toLead()).markdown).toContain('No task of project p1');
  });
});

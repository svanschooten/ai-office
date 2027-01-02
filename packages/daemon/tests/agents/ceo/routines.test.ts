/** Routines: small jobs and projects at set times (ADR-032). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  type OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import type { RoutinePlan } from '@svanschooten/ai-office-core/routines';
import { OfficeNotifications } from '../../../src/agents/ceo/notifications';
import { Routines } from '../../../src/agents/ceo/routines';
import { createOffice, type OfficeApp } from '../../../src/composition';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { aboutTheDisk } from '../../../../../tests/helpers/disk';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  fakeBackend,
  planFirst,
  type FakeBackend,
  type FakeReply,
} from '../../../../../tests/helpers/fake-backend';
import { officeFrom08 } from '../../../../../tests/helpers/office-08';

const DAY = 24 * 60 * 60_000;
const ANALYSIS = {
  formal_name: 'Report',
  details: 'A report',
  subprojects: [],
  team_composition: [{ position_id: 'writer', count: 1, reason: 'texts' }],
  complexity_estimate: 'low',
};
const call = (name: string, args: Record<string, unknown>): FakeReply => ({
  text: '',
  tool: { name, arguments: args },
});
const START = call('task_start', { task_id: 'T1' });
const SUBMIT = call('task_submit', { task_id: 'T1', summary: 'It is done' });
const BLOCK = call('task_block', { task_id: 'T1', reason: 'Which year?' });

describe('routines', { timeout: 30_000 }, () => {
  let base: string;
  let root: string;
  let config: OfficeConfig;
  let backend: FakeBackend;
  let app: OfficeApp;
  /** With a clock of the test's own. */
  let routines: Routines;
  let now: Date;
  let script: FakeReply[];
  let held: Promise<void> | undefined;

  const boot = async () => {
    app = createOffice(config, {
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
      models: backend.models,
    });
    await app.start();
    // Two at a time would each see half of what the other does
    await app.ceo.routines.close();
    routines = new Routines(
      (app.ceo as never as { context: never }).context,
      app.ceo.projects,
      app.ceo.jobs,
      () => now
    );
  };

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-routine-'));
    root = path.join(base, 'notes');
    fs.mkdirSync(root);
    officeFrom08(path.join(base, 'office'));
    config = loadOfficeConfig({ home: path.join(base, 'office'), env: {} });
    config.server.port = 0;
    backend = await fakeBackend();
    now = new Date(2099, 0, 5, 9, 0);
    script = [];
    held = undefined;
    backend.reply = async request => {
      if (request.messages.includes('Available positions you can use')) {
        return { text: JSON.stringify(ANALYSIS) };
      }
      await held;
      return script.shift() ?? { text: 'noted' };
    };
    await boot();
  }, 30_000);

  afterEach(async () => {
    await app.stop().catch(() => undefined);
    await backend.close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  const add = (more: Partial<RoutinePlan> = {}, seen = {}) =>
    routines.add(
      {
        name: 'Sum',
        kind: 'job',
        description: 'Add it all up',
        rootDirectory: root,
        schedule: { at: ['08:00'] },
        ...more,
      },
      seen
    );
  const later = async (days: number) => {
    now = new Date(now.getTime() + days * DAY);
    await routines.look();
  };
  const status = (id: string | undefined) =>
    app.office.getProject(id ?? '')?.status;
  const became = (id: string | undefined, wanted: string) =>
    eventually(() => expect(status(id)).toBe(wanted));
  const outcomes = async (id = 'R1') =>
    (await routines.runs(id)).map(r => r.outcome).reverse();
  const notices = async (text: string) =>
    (await app.office.getDatabase().messages.mailbox('user')).filter(
      m => m.status === 'pending' && m.subject.includes(text)
    );
  /** What the user is notified of, with the routines of this test. */
  const toldOf = async (id: string) =>
    (
      await new OfficeNotifications(
        (app.ceo as never as { context: never }).context,
        app.ceo.checkpoints,
        routines
      ).read()
    ).items
      .filter(n => n.projectId === id && !aboutTheDisk(n.text))
      .map(n => n.text);
  const newest = async () => (await routines.runs('R1'))[0]!;

  it('starts a small job when its time comes, and keeps what became of it', async () => {
    const routine = await add();
    expect(routine).toMatchObject({ id: 'R1', status: 'on', failures: 0 });
    expect(new Date(routine.nextAt!)).toEqual(new Date(2099, 0, 6, 8, 0));
    expect(routine).not.toHaveProperty('officeFiles');
    await routines.look();
    expect(await routines.runs('R1')).toEqual([]);

    script = [START, SUBMIT];
    await later(1);
    const run = await newest();
    expect(run).toMatchObject({
      number: 1,
      dueAt: routine.nextAt,
      outcome: 'running',
    });
    const project = app.office.getProject(run.projectId!)!;
    expect(project).toMatchObject({ kind: 'job', name: 'Sum, 2099-01-06' });
    expect(project.description).toContain('Add it all up');
    expect(project.description).toContain('run 1 of the routine "Sum"');
    // Its time has gone by
    await routines.look();
    expect(await outcomes()).toHaveLength(1);

    await became(run.projectId, 'completed');
    await routines.look();
    expect(await newest()).toMatchObject({ outcome: 'completed' });
    // Written down in the background
    await eventually(async () =>
      expect((await newest()).tokens).toBeGreaterThan(0)
    );

    // The next one puts it away, and the history stays
    await later(1);
    expect(status(run.projectId)).toBe('archived');
    expect(await outcomes()).toEqual(['completed', 'running']);
  });

  it('does what it missed once', async () => {
    await add();
    await later(30);
    expect(await outcomes()).toEqual(['running']);
    expect((await routines.get('R1')).nextAt).toBe(
      new Date(2099, 1, 5, 8, 0).toISOString()
    );
  });

  it('skips while the last one is at work, which is no failure', async () => {
    held = new Promise(() => undefined);
    await add();
    await later(1);
    await later(1);
    expect(await outcomes()).toEqual(['running', 'skipped']);
    expect((await newest()).note).toContain('still at work');
    expect((await routines.get('R1')).failures).toBe(0);
    await expect(routines.run('R1')).rejects.toThrow("isn't done");
  });

  it('waits for others in its folder, which is no failure', async () => {
    await add();
    await add({ name: 'Other' });
    script = [START, SUBMIT];
    await later(1);
    // Both are due, and the first is at work
    expect(await outcomes('R2')).toEqual([]);
    const due = new Date(2099, 0, 6, 8, 0);
    expect(new Date((await routines.get('R2')).nextAt!)).toEqual(due);
    await became((await newest()).projectId, 'completed');
    // Its last words would take a line of the next script
    await eventually(() =>
      expect(app.ceo.getStatus().scheduler.running).toEqual([])
    );

    script = [START, SUBMIT];
    await routines.look();
    const [other] = await routines.runs('R2');
    expect(other).toMatchObject({ dueAt: due.toISOString() });
    await became(other!.projectId, 'completed');
    await routines.look();
    expect(await outcomes('R2')).toEqual(['completed']);
    expect(await routines.get('R2')).toMatchObject({
      status: 'on',
      failures: 0,
      nextAt: new Date(2099, 0, 7, 8, 0).toISOString(),
    });
  });

  it('stops after three times in a row that the last one waits for you', async () => {
    script = [START, BLOCK];
    await add();
    await later(1);
    const { projectId } = await newest();
    await eventually(async () =>
      expect(await notices('needs your help')).toHaveLength(1)
    );
    await later(1);
    expect((await newest()).note).toContain('waits for you');
    expect(await notices('could not do its work')).toHaveLength(1);
    await later(1);
    // One notice at a time
    expect(await notices('could not do its work')).toHaveLength(1);
    await later(1);
    const stopped = await routines.get('R1');
    expect(stopped).toMatchObject({ status: 'stopped', failures: 3 });
    expect(stopped.nextAt).toBeUndefined();
    expect(await notices('Routine Sum stopped')).toHaveLength(1);
    await later(5);
    expect(await outcomes()).toHaveLength(4);

    await app.ceo.projects.cancelProject(projectId!);
    expect(await routines.resume('R1')).toMatchObject({
      status: 'on',
      failures: 0,
    });
    expect(await notices('Routine Sum')).toEqual([]);
    await later(1);
    expect(await outcomes()).toEqual([
      'cancelled',
      'skipped',
      'skipped',
      'skipped',
      'running',
    ]);
  });

  it('counts what could not be started, and a good run starts the count again', async () => {
    await add();
    fs.renameSync(root, `${root}-away`);
    await later(1);
    expect(await newest()).toMatchObject({ outcome: 'failed' });
    expect((await newest()).note).toContain('is not a folder');
    expect((await routines.get('R1')).failures).toBe(1);
    // Whoever starts it hears it at once, and it isn't counted
    await expect(routines.run('R1')).rejects.toThrow('is not a folder');
    expect((await routines.get('R1')).failures).toBe(1);

    fs.renameSync(`${root}-away`, root);
    script = [START, SUBMIT];
    await later(1);
    await became((await newest()).projectId, 'completed');
    await routines.look();
    expect((await routines.get('R1')).failures).toBe(0);
    expect(await notices('could not do its work')).toEqual([]);
  });

  it('approves the team and plan of a project itself', async () => {
    backend.reply = planFirst(async request => {
      if (request.messages.includes('Available positions you can use')) {
        return { text: JSON.stringify(ANALYSIS) };
      }
      const latest = JSON.stringify(
        (JSON.parse(request.messages) as unknown[]).at(-1)
      );
      return latest.includes('Plan the project now')
        ? call('submit_plan', { planSummary: 'The plan' })
        : { text: 'noted' };
    });
    await expect(add({ kind: 'project' })).rejects.toThrow('budget');
    // In the file: a reload of it puts back what is only in memory
    fs.writeFileSync(
      config.paths.configFile,
      'checkpoints: { default: [cost=1] }\n'
    );
    await eventually(() =>
      expect(config.global.checkpoints.default).toEqual(['cost=1'])
    );
    await add({ kind: 'project', budget: { cost: 2 } });
    const { projectId } = await routines.run('R1');
    expect(app.office.getProject(projectId!)).toMatchObject({
      status: 'analyzing',
      budget: { cost: 2 },
    });
    const told = () => toldOf(projectId!);
    await became(projectId, 'proposed');
    // The routine approves both, so there is nothing to tell
    expect(await told()).toEqual([]);
    await routines.look();
    await became(projectId, 'awaiting_plan_approval');
    expect(await told()).toEqual([]);
    await routines.look();
    await became(projectId, 'executing');
    expect(await outcomes()).toEqual(['running']);
    expect((await newest()).dueAt).toBeUndefined();

    // It has your checkpoints, and waits for you at each
    const { checkpoints } = app.ceo.board;
    expect(await checkpoints.list(projectId!)).toMatchObject([
      { kind: 'cost', status: 'open' },
    ]);
    await checkpoints.spent(projectId!, 1);
    expect(await told()).toEqual([expect.stringContaining('checkpoint')]);
    await later(1);
    expect(await newest()).toMatchObject({ outcome: 'skipped' });
    expect((await newest()).note).toContain('waits for you');
    expect(status(projectId)).toBe('executing');
    await expect(routines.run('R1')).rejects.toThrow("isn't done");
    await checkpoints.approve(projectId!, 'C1');
    expect(await told()).not.toContainEqual(
      expect.stringContaining('checkpoint')
    );
  });

  it('leaves a team it cannot hire to you', async () => {
    await add({ kind: 'project', budget: { cost: 2 } });
    const { projectId } = await routines.run('R1');
    await became(projectId, 'proposed');
    const context = (
      app.ceo as never as {
        context: { globalConfig: { max_total_workers: number } };
      }
    ).context;
    context.globalConfig.max_total_workers = 1;
    await routines.look();
    await routines.look();
    expect(status(projectId)).toBe('proposed');
    expect(await notices('could not be approved')).toHaveLength(1);
    expect(await toldOf(projectId!)).toContainEqual(
      expect.stringMatching(/^The team for .* waits for your approval$/)
    );
    await later(1);
    expect(await newest()).toMatchObject({ outcome: 'skipped' });
    expect((await newest()).note).toContain('waits for you');
  });

  it('uses only positions, playbooks and checks that you have seen', async () => {
    const file = path.join(root, '.ai-office', 'checks.yaml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'checks: []\n');
    await expect(add()).rejects.toThrow('already holds files');
    await add({}, { acceptOfficeFiles: true });
    await later(1);
    expect(await outcomes()).toEqual(['running']);
    await app.ceo.projects.cancelProject((await newest()).projectId!);

    // Changed since, by whoever: look again
    fs.writeFileSync(file, 'checks: [] # mine\n');
    await later(1);
    expect((await newest()).note).toContain('already holds files');
    await expect(routines.run('R1')).rejects.toThrow('already holds files');
    expect(await routines.run('R1', { acceptOfficeFiles: true })).toMatchObject(
      { outcome: 'running' }
    );
  });

  it('can be changed, paused and removed', async () => {
    await add({ budget: { tokens: 5 }, position: 'writer' });
    // The limit that isn't named stays
    expect((await routines.edit('R1', { budget: { cost: 3 } })).budget).toEqual(
      { tokens: 5, cost: 3 }
    );
    // Null takes one away
    const { budget } = await routines.edit('R1', { budget: { tokens: null } });
    expect(budget).toEqual({ cost: 3 });
    const changed = await routines.edit('r1', {
      name: ' Total ',
      budget: null,
      position: null,
      schedule: { at: ['10:00'], weekdays: ['monday'] },
    });
    expect(changed).toMatchObject({ name: 'Total' });
    expect(changed.budget).toBeUndefined();
    expect(changed.position).toBeUndefined();
    // Today is one
    expect(new Date(changed.nextAt!)).toEqual(new Date(2099, 0, 5, 10, 0));
    await expect(routines.edit('R1', { position: 'nobody' })).rejects.toThrow(
      'no position'
    );
    await expect(routines.edit('R1', { backend: 'fake' })).rejects.toThrow(
      'give both'
    );
    await expect(
      routines.edit('R1', {
        schedule: { at: ['10:00'], weekdays: ['monday'], monthDays: [1] },
      })
    ).rejects.toThrow('not both');

    expect((await routines.pause('R1')).nextAt).toBeUndefined();
    await expect(routines.pause('R1')).rejects.toThrow('paused already');
    await later(30);
    expect(await routines.runs('R1')).toEqual([]);
    // What was missed meanwhile isn't done
    await routines.resume('R1');
    await routines.look();
    expect(await routines.runs('R1')).toEqual([]);

    const { projectId } = await routines.run('R1');
    await routines.remove('R1');
    expect(await routines.list()).toEqual([]);
    expect(status(projectId)).toBe('executing');
    await expect(routines.get('R1')).rejects.toThrow('R1');
    expect((await add()).id).toBe('R2');
  });

  it('goes on after a restart, and never starts one twice', async () => {
    await add();
    await later(1);
    const { projectId } = await newest();
    // The office went down between writing a run down and starting it
    await app.office.getDatabase().routines.saveRun({
      ...(await newest()),
      number: 2,
      projectId: undefined,
    });
    await app.stop();
    script = [START, SUBMIT];
    await boot();
    await routines.look();
    expect(await newest()).toMatchObject({ number: 2, outcome: 'failed' });
    await became(projectId, 'completed');
    await routines.look();
    expect(await outcomes()).toEqual(['completed', 'failed']);
  });
});

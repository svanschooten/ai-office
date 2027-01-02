/** Small jobs: one worker, without a team or a plan (ADR-031). */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { notifyUser } from '../../../src/runtime/user-notices';
import { createOffice, OfficeApp } from '../../../src/composition';
import { OfficeDatabase } from '../../../src/store/office-database';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
  FakeReply,
  FakeRequest,
  fakeBackend,
} from '../../../../../tests/helpers/fake-backend';
import { officeFrom08 } from '../../../../../tests/helpers/office-08';

const ANALYSIS = {
  formal_name: 'Site',
  details: 'A small site',
  subprojects: [],
  team_composition: [{ position_id: 'coder', count: 1, reason: 'code' }],
  complexity_estimate: 'low',
};

const call = (name: string, args: Record<string, unknown>): FakeReply => ({
  text: '',
  tool: { name, arguments: args },
});
const START = call('task_start', { task_id: 'T1' });
const WRITE = call('write_file', { path: 'sum.md', content: '# Sum\n' });
const submit = (task = 'T1', summary = 'The sum is in sum.md') =>
  call('task_submit', { task_id: task, summary });
/**
 * What a worker does next, by what it did in this turn: for jobs that work
 * side by side, whose calls come in any order.
 */
const nextStep = ({ messages }: FakeRequest): FakeReply => {
  const turn = messages.slice(messages.lastIndexOf('"role":"user"'));
  if (turn.includes('"name":"task_submit"')) return { text: 'noted' };
  return turn.includes('"name":"task_start"') ? submit() : START;
};
const block = (reason: string) => call('task_block', { task_id: 'T1', reason });

describe('a small job', { timeout: 30_000 }, () => {
  let base: string;
  let root: string;
  let config: OfficeConfig;
  let backend: FakeBackend;
  let apps: OfficeApp[];
  let app: OfficeApp;
  /** What the worker answers next; after that it only talks. */
  let script: FakeReply[] | ((request: FakeRequest) => FakeReply);
  /** The worker answers nothing until this is resolved. */
  let held: Promise<void> | undefined;
  let working: FakeRequest[];
  /** What the CEO's analysis says besides. */
  let analysis: Record<string, unknown>;

  const boot = async () => {
    app = createOffice(config, {
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
      models: backend.models,
    });
    apps.push(app);
    await app.start();
  };
  const start = (more: Record<string, unknown> = {}) =>
    app.ceo.jobs.start({
      description: 'Add it all up',
      rootDirectory: root,
      ...more,
    });
  const status = (id: string) => app.office.getProject(id)?.status;
  const became = (id: string, wanted: string) =>
    eventually(() => expect(status(id)).toBe(wanted));
  const idle = () =>
    eventually(() => expect(app.ceo.getStatus().scheduler.running).toEqual([]));
  const team = (id: string) =>
    Array.from(app.office.getActiveWorkers().values()).filter(
      w => w.getConfig().current_project === id
    );
  const notices = async (subject: string) =>
    (await app.office.getDatabase().messages.mailbox('user')).filter(
      m => m.subject === subject && m.status === 'pending'
    );
  const stoppedNotice = () =>
    eventually(async () => {
      const [notice] = await notices('Your job needs your help');
      expect(notice).toBeDefined();
      return notice!;
    });

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-job-'));
    root = path.join(base, 'notes');
    fs.mkdirSync(root);
    officeFrom08(path.join(base, 'office'));
    config = loadOfficeConfig({ home: path.join(base, 'office'), env: {} });
    config.server.port = 0;
    backend = await fakeBackend();
    apps = [];
    script = [];
    held = undefined;
    working = [];
    analysis = {};
    backend.reply = async request => {
      if (request.messages.includes('Available positions you can use')) {
        return { text: JSON.stringify({ ...ANALYSIS, ...analysis }) };
      }
      working.push(request);
      await held;
      if (typeof script === 'function') return script(request);
      return script.shift() ?? { text: 'noted' };
    };
    await boot();
  }, 30_000);

  afterEach(async () => {
    for (const each of apps) await each.stop().catch(() => undefined);
    await backend.close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('is done by one worker, and completed when it hands it in', async () => {
    script = [START, WRITE, submit()];
    const job = await start();
    expect(job).toMatchObject({
      kind: 'job',
      name: 'Add it all up',
      status: 'executing',
    });
    expect(job.teamId).toBeUndefined();
    await became(job.id, 'completed');
    expect(fs.readFileSync(path.join(root, 'sum.md'), 'utf8')).toBe('# Sum\n');
    expect(team(job.id).map(w => w.getConfig().position)).toEqual([
      'assistant',
    ]);
    expect(await app.ceo.board.list(job.id)).toMatchObject([
      { id: 'T1', status: 'done', createdBy: 'user' },
    ]);
    const [notice] = await eventually(async () => {
      const found = await notices('Job done');
      expect(found).toHaveLength(1);
      return found;
    });
    expect(notice!.markdown).toContain('The sum is in sum.md');
    // The files as they were, and as the job left them
    await eventually(async () =>
      expect(
        (await app.ceo.savePoints!.list(job.id)).map(p => p.reason).sort()
      ).toEqual(['completed', 'start'])
    );
    // No document or name of a project is left in the folder
    expect(fs.existsSync(path.join(root, '.ai-office', 'project.md'))).toBe(
      false
    );
    const stored = await app.office.getDatabase().projects.get(job.id);
    expect(stored?.kind).toBe('job');

    await app.ceo.projects.acceptProject(job.id);
    expect(await notices('Job done')).toEqual([]);
  });

  it("has a position that names no model follow the CEO's", async () => {
    // As in a new office: nothing kept for the positions
    config.global.kept_models = {};
    app.ceo.moveTo('lmstudio', 'bigger');
    script = [START, WRITE, submit()];
    const job = await start();
    expect(team(job.id).map(w => w.getConfig().model)).toEqual(['bigger']);
    await became(job.id, 'completed');
  });

  it('tells the worker that it works alone', async () => {
    script = [START, submit()];
    const job = await start();
    await became(job.id, 'completed');
    const [first] = working;
    expect(first!.messages).toContain('there is no team');
    expect(first!.messages).not.toContain('Your project manager answers');
    expect(first!.tools).toContain('task_submit');
    expect(first!.tools).toContain('ask_user');
    expect(first!.tools).not.toContain('ask_worker');
    expect(first!.tools).not.toContain('notify_worker');
  });

  it('asks the user when the worker is stuck, and goes on with the answer', async () => {
    script = [START, block('Which year?')];
    const job = await start();
    const notice = await stoppedNotice();
    expect(notice.markdown).toContain('> Which year?');
    expect(notice.markdown).toContain(`ai-office job continue ${job.id}`);
    expect(notice.markdown).toContain(`ai-office job to-project ${job.id}`);
    expect(status(job.id)).toBe('executing');
    await idle();
    // It waits, and is not let go
    expect(team(job.id)).toHaveLength(1);

    script = [START, submit()];
    await app.ceo.jobs.goOn(job.id, { note: 'The last one' });
    await became(job.id, 'completed');
    expect(await notices('Your job needs your help')).toEqual([]);
    expect(working.some(r => r.messages.includes('The last one'))).toBe(true);
    await expect(app.ceo.jobs.goOn(job.id, {})).rejects.toThrow('is completed');
  });

  it('asks the user when the worker never hands it in', async () => {
    const job = await start();
    const notice = await stoppedNotice();
    expect(notice.markdown).toContain('without handing it in');
    expect(await app.ceo.board.list(job.id)).toMatchObject([
      { status: 'blocked' },
    ]);
  });

  it('can be told something while it is at work', async () => {
    let go!: () => void;
    held = new Promise(resolve => (go = resolve));
    script = [START, submit()];
    const job = await start();
    await expect(app.ceo.jobs.goOn(job.id, {})).rejects.toThrow('at work');
    await app.ceo.jobs.goOn(job.id, { note: 'Skip the drafts' });
    const [worker] = team(job.id);
    const mail = await app.office
      .getDatabase()
      .messages.mailbox(`worker:${worker!.getConfig().id}`);
    expect(mail.some(m => m.markdown === 'Skip the drafts')).toBe(true);
    go();
    await became(job.id, 'completed');
  });

  it('becomes a project with a team when it is too large', async () => {
    // In the file: a reload of it puts back what is only in memory
    fs.writeFileSync(
      config.paths.configFile,
      'checkpoints: { default: [design] }\n'
    );
    await eventually(() =>
      expect(config.global.checkpoints.default).toEqual(['design'])
    );
    script = [START, block('This is work for a team.\n# Status: done')];
    const job = await start({ budget: { tokens: 50_000 } });
    await stoppedNotice();
    await idle();
    const project = await app.ceo.jobs.toProject(job.id);
    expect(project.kind).toBeUndefined();
    expect(project.budget).toBeUndefined();
    await became(job.id, 'proposed');
    expect(team(job.id)).toEqual([]);
    expect(await app.ceo.board.list(job.id)).toMatchObject([
      { status: 'cancelled' },
    ]);
    expect(await notices('Your job needs your help')).toEqual([]);
    // The user's usual ones, as for any new project
    expect(await app.ceo.checkpoints.list(job.id)).toMatchObject([
      { kind: 'design' },
    ]);
    const analysis = backend.requests.find(r =>
      r.messages.includes('Available positions you can use')
    )!;
    // What the worker said is a quote: it can't pass for a part of the document
    expect(analysis.messages).toContain('> # Status: done');
    expect(analysis.messages).not.toContain('ID: assistant');
    await expect(app.ceo.jobs.toProject(job.id)).rejects.toThrow(
      'not a small job'
    );
  });

  it('goes on with a change, by the worker who did it', async () => {
    script = [START, submit()];
    const job = await start();
    await became(job.id, 'completed');
    await idle();
    const [before] = team(job.id).map(w => w.getConfig().id);
    script = [call('task_start', { task_id: 'T2' }), submit('T2', 'Shorter')];
    await app.ceo.projects.askForChange(job.id, 'Make it shorter');
    await became(job.id, 'completed');
    expect(await app.ceo.board.list(job.id)).toMatchObject([
      { status: 'done' },
      { status: 'done', owner: before, title: 'Make it shorter' },
    ]);
  });

  it('is as done as it was when a change is called off', async () => {
    script = [START, submit()];
    const job = await start();
    await became(job.id, 'completed');
    await idle();
    script = [
      call('task_start', { task_id: 'T2' }),
      call('task_block', { task_id: 'T2', reason: 'How short?' }),
    ];
    await app.ceo.projects.askForChange(job.id, 'Make it shorter');
    await stoppedNotice();
    await app.ceo.board.cancel(job.id, 'T2');
    expect(status(job.id)).toBe('completed');
    expect(await notices('Your job needs your help')).toEqual([]);
  });

  it('takes no checkpoint, as nobody would sort its work around one', async () => {
    script = [START, block('Which year?')];
    const job = await start();
    await stoppedNotice();
    expect(() => app.ceo.checkpoints.add(job.id, { kind: 'result' })).toThrow(
      /is a small job/
    );
  });

  it('starts again from a save point', async () => {
    script = [START, WRITE, block('Which year?')];
    const job = await start();
    await stoppedNotice();
    await idle();
    await app.ceo.projects.pauseProject(job.id);
    const { version } = await app.ceo.savePoints!.preview(job.id, 'S1');
    await app.ceo.projects.restoreProject(job.id, 'S1', version);
    expect(fs.existsSync(path.join(root, 'sum.md'))).toBe(false);
    script = [START, WRITE, submit()];
    await app.ceo.projects.resumeProject(job.id);
    await became(job.id, 'completed');
    expect(fs.existsSync(path.join(root, 'sum.md'))).toBe(true);
  });

  it('has a new worker for a change when the first was let go', async () => {
    script = [START, submit()];
    const job = await start();
    await became(job.id, 'completed');
    await idle();
    await team(job.id)[0]!.terminate();
    script = [call('task_start', { task_id: 'T2' }), submit('T2')];
    await app.ceo.projects.askForChange(job.id, 'Make it shorter');
    await became(job.id, 'completed');
    expect(team(job.id)).toHaveLength(1);
  });

  it('waits when its worker is let go, and gets another', async () => {
    script = [START, block('Which year?')];
    const job = await start({ position: 'writer' });
    await stoppedNotice();
    await idle();
    await team(job.id)[0]!.terminate();
    await became(job.id, 'paused');
    expect(await notices('The worker of your job left')).toHaveLength(1);
    script = [START, submit()];
    await app.ceo.projects.resumeProject(job.id);
    await became(job.id, 'completed');
    expect(team(job.id).map(w => w.getConfig().position)).toEqual(['writer']);
  });

  it('goes on after a restart', async () => {
    script = [START, block('Which year?')];
    const job = await start();
    await stoppedNotice();
    await idle();
    await app.stop();
    await boot();
    expect(status(job.id)).toBe('executing');
    expect(team(job.id)).toHaveLength(1);
    script = [START, submit()];
    await app.ceo.jobs.goOn(job.id, { note: 'The last one' });
    await became(job.id, 'completed');
  });

  /** Change what the stopped office kept, as a crash may have left it. */
  const asLeft = async (change: (database: OfficeDatabase) => unknown) => {
    await app.stop();
    const database = OfficeDatabase.openExisting(
      path.join(base, 'office', 'office.db')
    );
    await change(database);
    await database.close();
    await boot();
  };

  it('is completed after a crash that came just before', async () => {
    script = [START, block('Which year?')];
    const job = await start();
    await stoppedNotice();
    await idle();
    await asLeft(async database => {
      const [task] = await database.tasks.list(job.id);
      await database.tasks.save({ ...task!, status: 'done', note: 'It is 12' });
    });
    await became(job.id, 'completed');
    expect((await notices('Job done'))[0]!.markdown).toContain('It is 12');
  });

  it('is started after a crash that came just before', async () => {
    script = [START, submit()];
    await asLeft(database =>
      database.projects.save({
        id: 'cut-short',
        kind: 'job',
        name: 'Add it up',
        description: 'Add it all up',
        rootDirectory: root,
        status: 'staffing',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
    );
    await became('cut-short', 'completed');
    expect(team('cut-short')).toHaveLength(1);
  });

  it('becomes a project after a crash that came half-way', async () => {
    script = [START, block('This is work for a team.')];
    const job = await start();
    await stoppedNotice();
    await idle();
    await asLeft(async database => {
      await database.state.set(
        `to-project:${job.id}`,
        JSON.stringify({ note: 'This is work for a team.' })
      );
      const project = (await database.projects.get(job.id))!;
      await database.projects.save({
        ...project,
        kind: undefined,
        status: 'analyzing',
      });
    });
    await became(job.id, 'proposed');
    expect(team(job.id)).toEqual([]);
    expect(
      (await app.office.getDatabase().workers.listActive()).filter(
        w => w.config.current_project === job.id
      )
    ).toEqual([]);
    expect(await app.ceo.board.list(job.id)).toMatchObject([
      { status: 'cancelled' },
    ]);
    expect(await notices('Your job needs your help')).toEqual([]);
  });

  it('gives its place to another while it waits for the user', async () => {
    app.office.setMaxConcurrentTeams(1);
    script = [START, block('Which year?')];
    const first = await start();
    await stoppedNotice();
    await idle();

    // The first keeps its worker, and has no work
    const other = path.join(base, 'other');
    fs.mkdirSync(other);
    let release!: () => void;
    held = new Promise(resolve => (release = resolve));
    script = nextStep;
    const before = working.length;
    const second = await start({ rootDirectory: other });
    await eventually(() => expect(working.length).toBeGreaterThan(before));
    expect(app.office.admission(second.id)).toBe('run');
    expect(app.office.queuedProjects()).toEqual([]);

    // Helped on, it waits for its turn, and gets it
    await app.ceo.jobs.goOn(first.id, { note: 'The last one' });
    expect(app.office.queuedProjects()).toEqual([first.id]);
    release();
    await became(second.id, 'completed');
    await became(first.id, 'completed');
  });

  it('keeps no place after a restart either, while it waits', async () => {
    script = [START, block('Which year?')];
    const job = await start();
    await stoppedNotice();
    await idle();
    await app.stop();
    await boot();
    app.office.setMaxConcurrentTeams(1);
    expect(app.office.admission(job.id)).toBe('run');
    script = [START, submit()];
    const other = path.join(base, 'other');
    fs.mkdirSync(other);
    const second = await start({ rootDirectory: other });
    await became(second.id, 'completed');
  });

  describe('in place of a team', () => {
    const propose = async (more: Record<string, unknown> = {}) => {
      const { projectId } = await app.ceo.projects.submitProject({
        name: 'Sum',
        description: 'Add it all up',
        rootDirectory: root,
        ...more,
      });
      await became(projectId, 'proposed');
      return projectId;
    };
    const suggested = async (id: string) =>
      (await app.ceo.proposals.getTeamProposal(id)).smallJob;

    it('is proposed by the CEO, and done when the user chooses it', async () => {
      analysis = { one_worker: true, questions: ['Which year?'] };
      const id = await propose();
      expect(await suggested(id)).toBe(true);
      const project = app.office.getProject(id)!;
      const [question] = project.questions!;
      await app.ceo.projects.answerQuestion(id, question!, 'The last one');

      script = [START, WRITE, submit()];
      const job = await app.ceo.jobs.fromProject(id);
      expect(job).toMatchObject({ id, kind: 'job', name: 'Sum' });
      await became(id, 'completed');
      expect(team(id).map(w => w.getConfig().position)).toEqual(['assistant']);
      // The user's own words, with what they answered since
      const [task] = await app.ceo.board.list(id);
      expect(task!.description).toContain('Add it all up');
      expect(task!.description).toContain('The last one');
      expect(task!.description).not.toContain('A small site');
      expect(job.teamId).toBeUndefined();
      expect(app.office.getTeam(`team-${id}`)).toBeUndefined();
      const text = fs.readFileSync(
        path.join(root, '.ai-office', 'project.md'),
        'utf8'
      );
      expect(text).toContain('without a team');
      expect(text).not.toContain('coder');
    });

    it('has what the user wrote in the document, and the budget they set', async () => {
      analysis = { details: 'A site\n\n## Pages\nOne' };
      const description = 'Add <all> & more\n\n## Style\nPlain';
      const id = await propose({ description, name: undefined });
      const file = path.join(root, '.ai-office', 'project.md');
      const write = (from: string, to: string) => {
        const text = fs.readFileSync(file, 'utf8');
        expect(text).toContain(from);
        fs.writeFileSync(file, text.replace(from, to));
      };
      // As it was written, without the words of the CEO
      const project = app.office.getProject(id)!;
      expect(await app.ceo.projects.briefOf(project)).toBe(description);

      write('## Description\n', '## Description\nOnly for 2025. ');
      write('## Plan', '## Currency\nIn euro\n\n## Plan');
      await app.ceo.proposals.changeTeamProposal(id, [
        { op: 'set_budget', budget: { cost: 0.5 } },
      ]);
      script = [START, submit()];
      const job = await app.ceo.jobs.fromProject(id);
      expect(job.budget).toMatchObject({ cost: 0.5 });
      await became(id, 'completed');
      const [task] = await app.ceo.board.list(id);
      expect(task!.description).toBe(
        'Only for 2025. Add <all> & more\n\n## Style\nPlain\n\n## Currency\nIn euro'
      );
    });

    it('is not proposed for what is larger, or was a job already', async () => {
      analysis = { one_worker: true, complexity_estimate: 'medium' };
      const id = await propose();
      expect(await suggested(id)).toBeUndefined();
      await app.ceo.projects.deleteProject(id);

      analysis = { one_worker: true };
      script = [START, block('This is work for a team.')];
      const job = await start();
      await stoppedNotice();
      await idle();
      await app.ceo.jobs.toProject(job.id);
      await became(job.id, 'proposed');
      expect(await suggested(job.id)).toBeUndefined();
      // The user may still choose it
      script = [call('task_start', { task_id: 'T2' }), submit('T2')];
      await app.ceo.jobs.fromProject(job.id);
      await became(job.id, 'completed');
      expect(await app.ceo.board.list(job.id)).toMatchObject([
        { status: 'cancelled' },
        { status: 'done', description: 'Add it all up' },
      ]);
    });

    it('is not proposed again after the team was sent back', async () => {
      analysis = { one_worker: true };
      const id = await propose();
      await app.ceo.proposals.rejectTeamProposal(id, 'Add a writer');
      await became(id, 'proposed');
      expect(await suggested(id)).toBeUndefined();
    });

    it('can not be, with checkpoints or once the team is at work', async () => {
      analysis = { one_worker: true };
      const id = await propose({ checkpoints: [{ kind: 'result' }] });
      expect(await suggested(id)).toBeUndefined();
      await expect(app.ceo.jobs.fromProject(id)).rejects.toThrow(
        'has checkpoints'
      );
      expect(status(id)).toBe('proposed');
      await app.ceo.projects.cancelProject(id);
      await expect(app.ceo.jobs.fromProject(id)).rejects.toThrow(
        'is cancelled'
      );
    });

    it('goes on after a crash that came half-way', async () => {
      const id = await propose();
      script = [START, submit()];
      await asLeft(async database => {
        const project = (await database.projects.get(id))!;
        await database.projects.save({
          ...project,
          kind: 'job',
          status: 'staffing',
        });
      });
      await became(id, 'completed');
      expect(app.office.getProject(id)!.teamId).toBeUndefined();
      expect(app.office.getTeam(`team-${id}`)).toBeUndefined();
    });
  });

  it('is called off for good', async () => {
    script = [START, block('Which year?')];
    const job = await start();
    await stoppedNotice();
    await idle();
    await expect(app.ceo.board.cancel(job.id, 'T1')).rejects.toThrow(
      `ai-office project cancel ${job.id}`
    );
    await app.ceo.projects.cancelProject(job.id);
    expect(status(job.id)).toBe('cancelled');
    expect(team(job.id)).toEqual([]);
    await expect(app.ceo.projects.cancelProject(job.id)).rejects.toThrow();
    await app.ceo.projects.archiveProject(job.id);
  });

  it('is stopped at its budget, which can be raised', async () => {
    script = [START, block('Which year?')];
    const job = await start({ budget: { tokens: 100_000 } });
    await stoppedNotice();
    await idle();
    await app.office.getDatabase().usage.insert({
      backend: 'fake',
      model: 'm',
      projectId: job.id,
      workerId: team(job.id)[0]!.getConfig().id,
      steps: 1,
      inputTokens: 100_000,
      outputTokens: 0,
      cachedTokens: 0,
      durationMs: 1,
      cost: 0,
      ok: true,
    });
    await expect(
      app.ceo.jobs.goOn(job.id, { note: 'The last one' })
    ).rejects.toThrow('over its budget');
    script = [START, submit()];
    await app.ceo.jobs.goOn(job.id, {
      note: 'The last one',
      more: { tokens: 100_000 },
    });
    await became(job.id, 'completed');
  });

  it('is resumed, which settles the notice unless its worker is stuck', async () => {
    const { messages } = app.office.getDatabase();
    const pausedOver = async (id: string) => {
      await app.office.pauseBySystem(id, 'budget');
      await notifyUser(messages, {
        notify: { kind: 'problems', text: 'It is over its budget' },
        subject: 'Over its budget',
        markdown: 'It is over its budget',
        projectId: id,
        metadata: { projectId: id, jobStopped: id },
      });
    };
    let release!: () => void;
    held = new Promise(resolve => (release = resolve));
    script = [START, block('Which year?')];
    const job = await start();
    await pausedOver(job.id);
    await app.ceo.projects.resumeProject(job.id);
    expect(await notices('Over its budget')).toEqual([]);

    release();
    await stoppedNotice();
    await idle();
    await app.ceo.projects.pauseProject(job.id);
    await app.ceo.projects.resumeProject(job.id);
    expect(await notices('Your job needs your help')).toHaveLength(1);
  });

  describe('is refused', () => {
    it('in a folder where a job is at work, and may follow it', async () => {
      script = [START, block('Which year?')];
      const job = await start();
      await expect(start()).rejects.toThrow('is executing in');
      const inside = path.join(root, 'sub');
      fs.mkdirSync(inside);
      await expect(start({ rootDirectory: inside })).rejects.toThrow('nested');
      await expect(
        app.ceo.projects.submitProject({
          description: 'x',
          rootDirectory: root,
        })
      ).rejects.toThrow('is executing in');
      await stoppedNotice();
      await idle();
      script = [START, submit()];
      await app.ceo.jobs.goOn(job.id, { note: 'x' });
      await became(job.id, 'completed');
      await idle();

      script = [START, block('Again?')];
      const next = await start();
      await expect(
        app.ceo.projects.askForChange(job.id, 'Shorter')
      ).rejects.toThrow(next.id);
      expect(status(job.id)).toBe('completed');
    });

    it('without a folder, a position or something to do', async () => {
      await expect(
        start({ rootDirectory: path.join(base, 'none') })
      ).rejects.toThrow('is not a folder');
      await expect(start({ position: 'nobody' })).rejects.toThrow(
        'no position "nobody"'
      );
      await expect(start({ position: 'project-manager' })).rejects.toThrow(
        'manages a team'
      );
      for (const half of [{ backend: 'fake' }, { model: 'fake-model' }]) {
        await expect(start(half)).rejects.toThrow('give both');
      }
      await expect(start({ description: ' ' })).rejects.toThrow('what to do');
      expect(app.office.listProjects()).toEqual([]);
    });

    it('where the folder holds office files the user has not seen', async () => {
      const positions = path.join(root, '.ai-office', 'positions');
      fs.mkdirSync(positions, { recursive: true });
      fs.writeFileSync(path.join(positions, 'own.yaml'), 'id: own\n');
      await expect(start()).rejects.toThrow('already holds files');
    });

    it('a new analysis, as it has no team', async () => {
      script = [START, block('Which year?')];
      const job = await start();
      await expect(app.ceo.projects.reEvaluateProject(job.id)).rejects.toThrow(
        `job to-project ${job.id}`
      );
    });
  });
});

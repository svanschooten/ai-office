/** Stop, crash and restart of a whole office, with a fake model backend. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { createOffice, OfficeApp } from '../../../src/composition';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { InvalidTransition } from '@svanschooten/ai-office-core/lifecycle';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
  FakeReply,
  fakeBackend,
  planFirst,
} from '../../../../../tests/helpers/fake-backend';
import { officeFrom08 } from '../../../../../tests/helpers/office-08';

const ANALYSIS = {
  formal_name: 'Site',
  details: 'A small site',
  subprojects: [],
  team_composition: [{ position_id: 'coder', count: 1, reason: 'code' }],
  complexity_estimate: 'low',
};

describe('office restarts', { timeout: 20_000 }, () => {
  let home: string;
  let config: OfficeConfig;
  let backend: FakeBackend;
  let apps: OfficeApp[];
  let analyses: number;
  /** Answers to hold back, by a marker in the latest input. */
  let hold: { marker: string; gate: Promise<FakeReply> } | undefined;

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-restart-'));
    fs.rmSync(home, { recursive: true });
    officeFrom08(home);
    config = loadOfficeConfig({ home, env: {} });
    // A message a crash held is redelivered at once, not after seconds. Set
    // in the file: the running office reloads it
    fs.appendFileSync(
      config.paths.configFile,
      '\nturns:\n  backoff_base_ms: 10\n'
    );
    config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    backend = await fakeBackend();
    apps = [];
    analyses = 0;
    hold = undefined;
    backend.reply = planFirst(request => {
      if (request.messages.includes('Available positions you can use')) {
        analyses++;
        return { text: JSON.stringify(ANALYSIS) };
      }
      const latest = JSON.stringify(
        (JSON.parse(request.messages) as unknown[]).at(-1)
      );
      if (hold !== undefined && latest.includes(hold.marker)) {
        return hold.gate;
      }
      if (latest.includes('Plan the project now')) {
        return {
          text: '',
          tool: { name: 'submit_plan', arguments: { planSummary: 'plan' } },
        };
      }
      return { text: 'noted' };
    });
  });

  afterEach(async () => {
    for (const app of apps) await app.stop().catch(() => undefined);
    await backend.close();
    for (const dir of [home, `${home}-site`]) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  const boot = async () => {
    const app = createOffice(config, {
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
      models: backend.models,
    });
    apps.push(app);
    await app.start();
    return app;
  };

  const status = (app: OfficeApp, id: string, expected: string) =>
    expect(app.office.getProject(id)?.status).toBe(expected);
  const workers = (app: OfficeApp) =>
    Array.from(app.office.getActiveWorkers().values());
  const asked = (marker: string) =>
    backend.requests.filter(r => r.messages.includes(marker)).length;

  const propose = async (app: OfficeApp) => {
    // Beside the office's home: a project may not be inside it
    const root = `${home}-site`;
    fs.mkdirSync(root, { recursive: true });
    const { projectId } = await app.ceo.projects.submitProject({
      description: 'Build a site',
      rootDirectory: root,
    });
    await eventually(() => status(app, projectId, 'proposed'));
    return projectId;
  };

  /** An executing project whose lead is in the middle of its turn. */
  const executing = async (app: OfficeApp) => {
    const projectId = await propose(app);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(app, projectId, 'awaiting_plan_approval'));
    let release!: (reply: FakeReply) => void;
    hold = {
      marker: 'EXECUTION phase',
      gate: new Promise<FakeReply>(resolve => (release = resolve)),
    };
    await app.ceo.projects.approveProjectPlan(projectId);
    await eventually(() => expect(asked('EXECUTION phase')).toBeGreaterThan(0));
    return { projectId, release };
  };

  it('analyses a project after a stop in the middle of that', async () => {
    const first = await boot();
    const answer = backend.reply;
    backend.reply = () => new Promise<FakeReply>(() => undefined);
    const root = `${home}-site`;
    fs.mkdirSync(root, { recursive: true });
    const { projectId } = await first.ceo.projects.submitProject({
      description: 'Build a site',
      rootDirectory: root,
    });
    await eventually(() => expect(asked('Build a site')).toBe(1));
    await first.stop();
    status(first, projectId, 'analyzing');

    backend.reply = answer;
    const second = await boot();
    await eventually(() => status(second, projectId, 'proposed'));
    expect(analyses).toBe(1);
    const inbox = await second.office.getDatabase().messages.mailbox('user');
    expect(inbox.filter(m => m.subject.includes('failed'))).toEqual([]);
  });

  it('pauses an executing project after a crash, and resumes it', async () => {
    const first = await boot();
    const { projectId, release } = await executing(first);
    const seen = (await first.office.getDatabase().events.list()).at(-1)!.seq;
    // The process dies: nothing is wound down or saved
    (first.ceo as any).scheduler.close();
    await first.api.close(0);
    await first.office.getDatabase().close();
    // Still stopped after the test: its file watchers would move up to the
    // temporary folder once the office's own is deleted, and look through all
    // of it for every file that any other test makes there
    const before = analyses;

    const second = await boot();

    status(second, projectId, 'paused');
    expect(second.office.getProject(projectId)?.pauseReason).toBe(
      'recovered_after_crash'
    );
    const inbox = (await second.ceo.inbox.listInbox()).map(i => i.text);
    expect(inbox.join('\n')).toContain('stopped unexpectedly');
    expect(workers(second)).toEqual([]);
    // Paused before any turn could work on it
    const [firstEvent] = await second.office
      .getDatabase()
      .events.list({ after: seen, types: ['project.paused', 'turn.started'] });
    expect(firstEvent?.type).toBe('project.paused');

    hold = undefined;
    const calls = asked('EXECUTION phase');
    // Their names are not given to others meanwhile
    const { nameAllocator } = (second.ceo as any).context;
    for (const { config } of await second.office
      .getDatabase()
      .workers.listActive()) {
      expect(nameAllocator.isAllocated(config.name)).toBe(true);
    }
    await second.ceo.projects.resumeProject(projectId);

    status(second, projectId, 'executing');
    expect(workers(second)).toHaveLength(2);
    // The interrupted task runs again; nothing is analysed anew
    await eventually(() =>
      expect(asked('EXECUTION phase')).toBeGreaterThan(calls)
    );
    expect(analyses).toBe(before);
    release({ text: 'late' });
  });

  it('winds down on stop and carries on after a restart', async () => {
    const first = await boot();
    const { projectId, release } = await executing(first);
    const hired = workers(first).map(w => w.getConfig().id);

    await first.stop();
    release({ text: 'late' });
    hold = undefined;
    const calls = asked('EXECUTION phase');
    const second = await boot();

    status(second, projectId, 'executing');
    // The same workers, from the store
    expect(
      workers(second)
        .map(w => w.getConfig().id)
        .sort()
    ).toEqual(hired.sort());
    await eventually(() =>
      expect(asked('EXECUTION phase')).toBeGreaterThan(calls)
    );
    // The interrupted task cost no attempt
    const lead = workers(second).find(w => w.getConfig().lead === true)!;
    const task = (
      await second.office.getDatabase().messages.mailbox(lead.address)
    ).find(m => m.subject === 'Start Execution');
    expect(task?.attempts).toBe(0);
  });

  it('ends the workers of a deleted project', async () => {
    const app = await boot();
    const { projectId, release } = await executing(app);
    const database = app.office.getDatabase();

    await app.ceo.projects.deleteProject(projectId);
    release({ text: 'late' });

    expect(workers(app)).toEqual([]);
    expect(await database.workers.listActive()).toEqual([]);
    // Losing its manager this way asks for nothing
    const types = (await database.events.list()).map(e => e.type);
    expect(types).not.toContain('project.manager_lost');
    expect(types).not.toContain('staff.requested');
  });

  it('ends workers that are not running when their project is deleted', async () => {
    const first = await boot();
    const { projectId, release } = await executing(first);
    await first.ceo.projects.pauseProject(projectId);
    await first.stop();
    release({ text: 'late' });
    const second = await boot();
    expect(workers(second)).toEqual([]);
    const database = second.office.getDatabase();
    expect(await database.workers.listActive()).not.toEqual([]);

    await second.ceo.projects.deleteProject(projectId);

    expect(await database.workers.listActive()).toEqual([]);
  });

  it('ends at start the workers of projects that are gone, and no others', async () => {
    const first = await boot();
    const { projectId, release } = await executing(first);
    const database = first.office.getDatabase();
    const [hired] = await database.workers.listActive();
    await database.workers.saveConfig({
      ...hired!.config,
      id: 'worker-free',
      team: undefined,
      current_project: undefined,
    });
    // As an earlier version deleted it: the workers stayed
    await first.office.deleteProject(projectId);
    await first.stop();
    release({ text: 'late' });

    const second = await boot();

    expect(
      (await second.office.getDatabase().workers.listActive()).map(w => w.id)
    ).toEqual(['worker-free']);
  });

  it('keeps a proposal across a restart and approves it', async () => {
    const first = await boot();
    const projectId = await propose(first);
    await first.stop();

    const second = await boot();
    await second.ceo.hiring.approveTeam(`team-${projectId}`);

    await eventually(() => status(second, projectId, 'awaiting_plan_approval'));
    expect(analyses).toBe(1);
  });

  it('finishes hiring a team cut short, without hiring twice', async () => {
    const first = await boot();
    const projectId = await propose(first);
    // Hiring is the CEO's team hiring service
    const hiring = (first.ceo as any).hiring;
    const hire = hiring.hireWorker.bind(hiring);
    let hires = 0;
    hiring.hireWorker = async (...args: unknown[]) => {
      if (++hires === 1) return hire(...args);
      // Paused half way through hiring
      await first.ceo.projects.pauseProject(projectId);
      throw new Error('cut short');
    };
    await expect(
      first.ceo.hiring.approveTeam(`team-${projectId}`)
    ).rejects.toThrow('cut short');
    status(first, projectId, 'paused');
    await first.stop();

    const second = await boot();
    await second.ceo.projects.resumeProject(projectId);

    await eventually(() => status(second, projectId, 'awaiting_plan_approval'));
    expect(
      (await second.office.getDatabase().workers.list()).map(
        w => w.config.position
      )
    ).toEqual(['project-manager', 'coder']);
    expect(second.office.getTeam(`team-${projectId}`)?.status).toBe('active');
  });

  it('counts a worker hired before slots had ids when finishing a team', async () => {
    const first = await boot();
    const projectId = await propose(first);
    // Hiring is the CEO's team hiring service
    const hiring = (first.ceo as any).hiring;
    const hire = hiring.hireWorker.bind(hiring);
    let hires = 0;
    hiring.hireWorker = async (...args: unknown[]) => {
      if (++hires === 1) return hire(...args);
      await first.ceo.projects.pauseProject(projectId);
      throw new Error('cut short');
    };
    await expect(
      first.ceo.hiring.approveTeam(`team-${projectId}`)
    ).rejects.toThrow('cut short');
    // As stored by a version without slot ids
    const workers = first.office.getDatabase().workers;
    for (const record of await workers.list()) {
      const { slot_id: _, ...config } = record.config;
      await workers.saveConfig(config, record.status);
    }
    await first.stop();

    const second = await boot();
    await second.ceo.projects.resumeProject(projectId);

    await eventually(() => status(second, projectId, 'awaiting_plan_approval'));
    expect(
      (await second.office.getDatabase().workers.list()).map(
        w => w.config.position
      )
    ).toEqual(['project-manager', 'coder']);
  });

  it('cancels a project at work: turns stop, workers go, all is closed', async () => {
    const app = await boot();
    const { projectId, release } = await executing(app);
    const database = app.office.getDatabase();
    const lead = workers(app).find(w => w.getConfig().lead === true)!;
    const leadId = lead.getConfig().id;
    const coder = workers(app)
      .find(w => w !== lead)!
      .getConfig();
    await app.ceo.board.create(
      { workerId: leadId, projectId },
      {
        title: 'page',
        description: 'd',
        definitionOfDone: 'there',
        owner: coder.name,
      }
    );
    const staff = await app.ceo.oversight.requestStaff(
      { workerId: leadId, name: 'Lead', projectId },
      { positionId: 'tester', count: 1, reason: 'tests' }
    );
    for (const [id, intent, status, project] of [
      ['question', 'request', 'awaiting_user', projectId],
      ['escalation', 'escalation', 'pending', projectId],
      ['notice', 'notification', 'pending', projectId],
      ['elsewhere', 'escalation', 'pending', undefined],
      ['notice-elsewhere', 'notification', 'pending', undefined],
    ] as const) {
      await database.addToInbox({
        id,
        from: `worker:${leadId}`,
        to: 'user',
        intent,
        subject: id,
        markdown: id,
        projectId: project,
        createdAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
        status,
      });
    }

    await app.ceo.projects.cancelProject(projectId);
    release({ text: 'late' });

    status(app, projectId, 'cancelled');
    expect(workers(app)).toEqual([]);
    expect(await database.workers.listActive()).toEqual([]);
    expect(await app.ceo.board.list(projectId)).toMatchObject([
      { id: 'T1', status: 'cancelled', owner: coder.id },
    ]);
    const open = (await app.ceo.inbox.listInbox()).map(i => i.id);
    expect(open).toContain('elsewhere');
    expect(open).toContain('notice-elsewhere');
    for (const id of ['question', 'escalation', 'notice', staff]) {
      expect(open).not.toContain(id);
    }
    await expect(app.ceo.hiring.approveStaff(staff)).rejects.toThrow();
    const project = app.office.getProject(projectId)!;
    expect(app.office.getTeam(project.teamId!)?.status).toBe('disbanded');
    // Nobody lost a manager, or was asked to give out its tasks again
    const types = (await database.events.list()).map(e => e.type);
    expect(types).toContain('project.cancelled');
    expect(types).not.toContain('project.manager_lost');
    // Files and history stay
    const document = path.join(`${home}-site`, '.ai-office', 'project.md');
    expect(fs.readFileSync(document, 'utf8')).toContain('Status: cancelled');
    expect(fs.readFileSync(document, 'utf8')).toContain('| T1 | cancelled |');
    for (const change of [
      () => app.ceo.projects.cancelProject(projectId),
      () => app.ceo.projects.resumeProject(projectId),
      () => app.ceo.projects.reEvaluateProject(projectId),
    ]) {
      await expect(change()).rejects.toThrow(InvalidTransition);
    }

    await app.stop();
    const again = await boot();
    status(again, projectId, 'cancelled');
    expect(workers(again)).toEqual([]);
    await again.ceo.projects.archiveProject(projectId);
    status(again, projectId, 'archived');
  });

  it.each(['cancel', 'archive', 'restart'] as const)(
    'finishes a cancellation that failed part way: %s',
    async how => {
      let app = await boot();
      const { projectId, release } = await executing(app);
      const lead = workers(app).find(w => w.getConfig().lead === true)!;
      await app.ceo.board.create(
        { workerId: lead.getConfig().id, projectId },
        { title: 'page', description: 'd', definitionOfDone: 'there' }
      );
      // Fails after the worker has marked itself terminated
      (lead as any).setState = async () => {
        throw new Error('database is busy');
      };
      await expect(app.ceo.projects.cancelProject(projectId)).rejects.toThrow(
        'busy'
      );
      release({ text: 'late' });
      status(app, projectId, 'cancelled');
      const left = await app.office.getDatabase().workers.listActive();
      expect(left.length).toBeGreaterThan(0);

      if (how === 'cancel') await app.ceo.projects.cancelProject(projectId);
      if (how === 'archive') await app.ceo.projects.archiveProject(projectId);
      if (how === 'restart') {
        await app.stop();
        app = await boot();
      }

      status(app, projectId, how === 'archive' ? 'archived' : 'cancelled');
      expect(workers(app)).toEqual([]);
      const database = app.office.getDatabase();
      expect(await database.workers.listActive()).toEqual([]);
      expect(await app.ceo.board.list(projectId)).toMatchObject([
        { status: 'cancelled' },
      ]);
      const types = (await database.events.list()).map(e => e.type);
      expect(types.filter(t => t === 'project.cancelled')).toHaveLength(1);
      await expect(app.ceo.projects.cancelProject(projectId)).rejects.toThrow(
        InvalidTransition
      );
    }
  );

  it('cancels a paused project, and one that waits for its team', async () => {
    const app = await boot();
    const projectId = await propose(app);
    await app.ceo.projects.pauseProject(projectId);
    await app.ceo.projects.cancelProject(projectId);
    status(app, projectId, 'cancelled');
    expect(await app.ceo.inbox.listInbox()).toEqual([]);
    await expect(
      app.ceo.hiring.approveTeam(`team-${projectId}`)
    ).rejects.toThrow();
  });

  it('lets go those hired while the project is cancelled', async () => {
    const app = await boot();
    const projectId = await propose(app);
    const hiring = (app.ceo as any).hiring;
    const hire = hiring.hireWorker.bind(hiring);
    let cancelled: Promise<unknown> | undefined;
    hiring.hireWorker = async (...args: unknown[]) => {
      cancelled ??= app.ceo.projects.cancelProject(projectId);
      await eventually(() => status(app, projectId, 'cancelled'));
      return hire(...args);
    };
    await expect(
      app.ceo.hiring.approveTeam(`team-${projectId}`)
    ).rejects.toThrow();
    await cancelled;
    status(app, projectId, 'cancelled');
    expect(workers(app)).toEqual([]);
    expect(await app.office.getDatabase().workers.listActive()).toEqual([]);
  });

  it('archives a finished project: workers go, history stays, read-only', async () => {
    const app = await boot();
    const { projectId, release } = await executing(app);
    await expect(app.ceo.projects.archiveProject(projectId)).rejects.toThrow(
      InvalidTransition
    );
    release({ text: 'done' });
    const project = app.office.getProject(projectId)!;
    await app.office.lifecycle.project(project, 'complete', 'test');

    await app.ceo.projects.archiveProject(projectId);

    status(app, projectId, 'archived');
    expect(workers(app)).toEqual([]);
    const database = app.office.getDatabase();
    expect(await database.workers.listActive()).toEqual([]);
    expect(await database.workers.list()).toHaveLength(2);
    expect(app.office.getTeam(project.teamId!)?.status).toBe('disbanded');
    for (const change of [
      () => app.ceo.projects.updateProject(projectId, { name: 'x' }),
      () => app.ceo.projects.setProjectBudget(projectId, { tokens: 1 }),
      () => app.ceo.projects.resumeProject(projectId),
      () => app.ceo.projects.pauseProject(projectId),
      () => app.ceo.projects.reEvaluateProject(projectId),
    ]) {
      await expect(change()).rejects.toThrow(InvalidTransition);
    }
  });
});

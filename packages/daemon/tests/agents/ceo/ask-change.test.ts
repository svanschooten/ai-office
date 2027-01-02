/** Accepting the result of a completed project, or asking for a change. */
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
import type { Oversight } from '../../../src/agents/ceo/oversight';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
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

describe('a completed project', { timeout: 30_000 }, () => {
  let base: string;
  let config: OfficeConfig;
  let backend: FakeBackend;
  let apps: OfficeApp[];
  let app: OfficeApp;
  let id: string;

  const boot = async () => {
    app = createOffice(config, {
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
      models: backend.models,
    });
    apps.push(app);
    await app.start();
  };
  const status = () => app.office.getProject(id)?.status;
  const idle = () =>
    eventually(() => expect(app.ceo.getStatus().scheduler.running).toEqual([]));
  const team = () => Array.from(app.office.getActiveWorkers().values());
  const actor = (position: string) => ({
    projectId: id,
    workerId: team()
      .map(w => w.getConfig())
      .find(c => c.position === position)!.id,
  });
  /** The team does a task, and its manager completes the project. */
  const complete = async (title: string) => {
    const lead = actor('project-manager');
    const coder = actor('coder');
    const { board } = app.ceo;
    const { id: task } = await board.create(lead, {
      title,
      description: title,
      definitionOfDone: 'It is there',
      owner: coder.workerId,
    });
    await board.start(coder, task);
    await board.submit(coder, task, `Made ${title}`);
    await board.update(lead, task, { status: 'done' });
    const { oversight } = app.ceo as unknown as { oversight: Oversight };
    await oversight.completeProject(lead, 'It is made');
    await idle();
    expect(status()).toBe('completed');
  };
  const rest = async () => {
    await idle();
    for (const worker of team()) {
      await eventually(async () =>
        expect(await worker.getStatus()).toBe('idle')
      );
      await worker.retire();
    }
    expect(team()).toEqual([]);
  };
  const completedNotices = async () =>
    (await app.office.getDatabase().messages.mailbox('user')).filter(
      m => m.subject === 'Project Completed' && m.status === 'pending'
    );
  const spend = (workerId: string, cost: number) =>
    app.office.getDatabase().usage.insert({
      backend: 'fake',
      model: 'm',
      projectId: id,
      workerId,
      steps: 1,
      inputTokens: 900,
      outputTokens: 100,
      cachedTokens: 0,
      durationMs: 1,
      cost,
      ok: true,
    });

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-change-'));
    officeFrom08(path.join(base, 'office'));
    config = loadOfficeConfig({ home: path.join(base, 'office'), env: {} });
    config.server.port = 0;
    backend = await fakeBackend();
    apps = [];
    backend.reply = planFirst(request => {
      if (request.messages.includes('Available positions you can use')) {
        return { text: JSON.stringify(ANALYSIS) };
      }
      const latest = JSON.stringify(
        (JSON.parse(request.messages) as unknown[]).at(-1)
      );
      if (latest.includes('Plan the project now')) {
        return {
          text: '',
          tool: { name: 'submit_plan', arguments: { planSummary: 'plan' } },
        };
      }
      return { text: 'noted' };
    });
    await boot();
    const root = path.join(base, 'site');
    fs.mkdirSync(root);
    ({ projectId: id } = await app.ceo.projects.submitProject({
      description: 'Build a site',
      rootDirectory: root,
    }));
    await eventually(() => expect(status()).toBe('proposed'));
    await app.ceo.hiring.approveTeam(`team-${id}`);
    await eventually(() => expect(status()).toBe('awaiting_plan_approval'));
    await idle();
    await app.ceo.projects.approveProjectPlan(id);
    await idle();
    // It takes a project all the way there: as long as a test may take
  }, 30_000);

  afterEach(async () => {
    for (const each of apps) await each.stop().catch(() => undefined);
    await backend.close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('is accepted once, and that is kept', async () => {
    await expect(app.ceo.projects.acceptProject(id)).rejects.toThrow(
      'is executing'
    );
    await complete('the page');
    expect(await completedNotices()).toHaveLength(1);
    const { acceptedAt } = await app.ceo.projects.acceptProject(id);
    expect(acceptedAt).toBeDefined();
    expect(status()).toBe('completed');
    expect(await completedNotices()).toEqual([]);
    expect((await app.ceo.projects.acceptProject(id)).acceptedAt).toBe(
      acceptedAt
    );
    const stored = await app.office.getDatabase().projects.get(id);
    expect(stored?.acceptedAt).toBe(acceptedAt);
  });

  it('goes on with the same team, which rested, when a change is asked for', async () => {
    await expect(
      app.ceo.projects.askForChange(id, 'Make it blue')
    ).rejects.toThrow('is executing');
    await complete('the page');
    await app.ceo.projects.acceptProject(id);
    const before = team().map(w => w.getConfig().id);
    await rest();

    const { taskId, project } = await app.ceo.projects.askForChange(
      id,
      'Make it blue\nAll of it, please.'
    );
    expect(project).toMatchObject({ status: 'executing' });
    expect(project.acceptedAt).toBeUndefined();
    expect(
      team()
        .map(w => w.getConfig().id)
        .sort()
    ).toEqual(before.sort());
    const task = (await app.ceo.board.list(id)).find(t => t.id === taskId)!;
    expect(task).toMatchObject({ title: 'Make it blue', createdBy: 'user' });
    expect(task.description).toContain('All of it, please.');
    // The manager was at rest when it was sent, and gets it all the same
    await eventually(() =>
      expect(
        backend.requests.some(r =>
          r.messages.includes(`It is on the board as ${taskId}`)
        )
      ).toBe(true)
    );
    const document = path.join(base, 'site', '.ai-office', 'project.md');
    expect(fs.readFileSync(document, 'utf8')).toContain('Make it blue');

    // Not complete before the change is settled
    await idle();
    await expect(complete('the colour')).rejects.toThrow(taskId);
    await app.ceo.board.update(actor('project-manager'), taskId, {
      status: 'done',
    });
    await complete('the rest');
  });

  it('goes on after a restart too', async () => {
    await complete('the page');
    await app.stop();
    await boot();
    expect(team()).toEqual([]);
    await app.ceo.projects.askForChange(id, 'Make it blue');
    expect(team()).toHaveLength(2);
  });

  it('is refused a change while its folder is gone', async () => {
    await complete('the page');
    const site = path.join(base, 'site');
    fs.renameSync(site, `${site}-kept`);
    await expect(
      app.ceo.projects.askForChange(id, 'Make it blue')
    ).rejects.toThrow('ai-office project move');
    expect(status()).toBe('completed');
    expect(await app.ceo.board.list(id)).toHaveLength(1);

    await app.ceo.projects.updateProject(
      id,
      { rootDirectory: `${site}-kept` },
      { acceptOfficeFiles: true }
    );
    await app.ceo.projects.askForChange(id, 'Make it blue');
    expect(status()).toBe('executing');
  });

  // Nothing is closed to root
  it.skipIf(process.getuid?.() === 0)(
    'has its team back when its document can not be written',
    async () => {
      await complete('the page');
      await rest();
      const closed = path.join(base, 'site', '.ai-office');
      fs.chmodSync(closed, 0o555);
      try {
        await app.ceo.projects.askForChange(id, 'Make it blue');
        expect(status()).toBe('executing');
        expect(team()).toHaveLength(2);
        await idle();
      } finally {
        fs.chmodSync(closed, 0o755);
      }
    }
  );

  it('gets its budget on top of what it used', async () => {
    await complete('the page');
    await app.ceo.projects.setProjectBudget(id, { cost: 2 });
    await spend(actor('coder').workerId, 2);
    await expect(
      app.ceo.projects.askForChange(id, 'Make it blue')
    ).rejects.toThrow('over its budget');
    // Refused: nothing changed
    expect(status()).toBe('completed');
    expect(await app.ceo.board.list(id)).toHaveLength(1);

    const { project } = await app.ceo.projects.askForChange(
      id,
      'Make it blue',
      {
        cost: 0.5,
      }
    );
    expect(project.budget?.cost).toBeCloseTo(2.5);
    expect(project.status).toBe('executing');
  });

  it('waits for a new manager when its own has left', async () => {
    await complete('the page');
    const lead = actor('project-manager').workerId;
    await app.office.getActiveWorkers().get(lead)!.terminate();
    const { taskId, project } = await app.ceo.projects.askForChange(
      id,
      'Make it blue'
    );
    expect(project).toMatchObject({
      status: 'paused',
      pauseReason: 'project_manager',
    });
    expect((await app.ceo.board.list(id)).map(t => t.id)).toContain(taskId);
  });

  it('refuses a change without words, or more workers than allowed', async () => {
    await complete('the page');
    await expect(app.ceo.projects.askForChange(id, '  ')).rejects.toThrow(
      'what to change'
    );
    const { context } = app.ceo as unknown as {
      context: { globalConfig: { max_total_workers?: number } };
    };
    context.globalConfig.max_total_workers = 1;
    await expect(
      app.ceo.projects.askForChange(id, 'Make it blue')
    ).rejects.toThrow('max_total_workers');
    expect(status()).toBe('completed');
  });
});

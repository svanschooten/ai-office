/** Moving a project's folder, with its hired workers. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { ConflictError } from '@svanschooten/ai-office-core/errors';
import { createOffice, OfficeApp } from '../../../src/composition';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { WorkerRepository } from '../../../src/store/repositories/workers';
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
  team_composition: [{ position_id: 'coder', count: 2, reason: 'code' }],
  complexity_estimate: 'low',
};

describe("moving a project's folder", { timeout: 30_000 }, () => {
  let base: string;
  /** The office's own; projects are beside it. */
  let home: string;
  let config: OfficeConfig;
  let backend: FakeBackend;
  let apps: OfficeApp[];

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-move-'));
    home = path.join(base, 'office');
    officeFrom08(home);
    config = loadOfficeConfig({ home, env: {} });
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
      const write = /WRITE (\w+\.txt)/.exec(latest);
      if (write !== null) {
        return {
          text: '',
          tool: {
            name: 'write_file',
            arguments: { path: write[1], content: 'here' },
          },
        };
      }
      return { text: 'noted' };
    });
  });

  afterEach(async () => {
    for (const app of apps) await app.stop().catch(() => undefined);
    await backend.close();
    fs.rmSync(base, { recursive: true, force: true });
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

  const folder = (name: string) => {
    const full = path.join(base, name);
    fs.mkdirSync(full, { recursive: true });
    return fs.realpathSync(full);
  };

  const coders = (app: OfficeApp) =>
    Array.from(app.office.getActiveWorkers().values()).filter(
      w => w.getConfig().position === 'coder'
    );
  const storedFolders = async (app: OfficeApp) =>
    new Set(
      (await app.office.getDatabase().workers.listActive()).map(
        w => w.config.root_directory
      )
    );

  /** No turn runs, or the one a pause interrupted has ended. */
  const idle = (app: OfficeApp) =>
    eventually(() => expect(app.ceo.getStatus().scheduler.running).toEqual([]));

  /** A staffed project whose plan waits for approval. */
  const staffed = async (app: OfficeApp) => {
    const old = folder('old');
    const { projectId } = await app.ceo.projects.submitProject({
      description: 'Build a site',
      rootDirectory: old,
    });
    const status = () => app.office.getProject(projectId)?.status;
    await eventually(() => expect(status()).toBe('proposed'));
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => expect(status()).toBe('awaiting_plan_approval'));
    await idle(app);
    return { projectId, old };
  };

  const write = async (
    app: OfficeApp,
    id: string,
    file: string,
    to = coders(app)[0]!.address
  ) => {
    await app.ceo.getMessageBus().publish({
      id: `write-${file}`,
      from: 'user',
      to,
      intent: 'request',
      subject: 'write',
      markdown: `WRITE ${file}`,
      projectId: id,
      createdAt: new Date().toISOString(),
    });
  };

  const written = (dir: string, file: string) =>
    eventually(() => expect(fs.existsSync(path.join(dir, file))).toBe(true));

  it('is refused while the project is under way', async () => {
    const app = await boot();
    const { projectId, old } = await staffed(app);

    await expect(
      app.ceo.projects.updateProject(projectId, {
        rootDirectory: folder('new'),
      })
    ).rejects.toThrow(`ai-office project pause ${projectId}`);

    expect(app.office.getProject(projectId)?.rootDirectory).toBe(old);
    expect(await storedFolders(app)).toEqual(new Set([old]));
    // What leaves the folder as it is, is not held back
    await app.ceo.projects.updateProject(projectId, {
      name: 'x',
      rootDirectory: old,
    });
  });

  it('is refused while a worker still finishes a turn', async () => {
    const app = await boot();
    const { projectId } = await staffed(app);
    await app.ceo.projects.pauseProject(projectId);
    vi.spyOn(coders(app)[0]!, 'isGenerating', 'get').mockReturnValue(true);

    await expect(
      app.ceo.projects.updateProject(projectId, {
        rootDirectory: folder('new'),
      })
    ).rejects.toThrow(ConflictError);
  });

  it('knows the files you attached in the new folder', async () => {
    const app = await boot();
    const { projectId, old } = await staffed(app);
    const { attachments } = app.office.getDatabase();
    await attachments.put({
      id: 'f1',
      tokenId: 't',
      projectId,
      folder: old,
      name: 'a.txt',
      type: 'text/plain',
      bytes: 1,
      createdAt: new Date().toISOString(),
    });
    await app.ceo.projects.pauseProject(projectId);
    await idle(app);
    const next = folder('new');
    await app.ceo.projects.updateProject(projectId, { rootDirectory: next });
    expect((await attachments.get('f1'))?.folder).toBe(next);
  });

  it('takes along a worker hired while it moves', async () => {
    const app = await boot();
    const { projectId } = await staffed(app);
    await app.ceo.projects.pauseProject(projectId);
    await idle(app);
    const next = folder('new');
    const database = app.office.getDatabase();
    await database.staffRequests.add({
      id: 'staff-1',
      projectId,
      positionId: 'coder',
      count: 1,
      reason: 'help',
      requestedBy: 'ceo',
      lead: false,
    });
    // Holds the hire between making the worker and saving it
    let release!: () => void;
    const held = new Promise<void>(resolve => (release = resolve));
    const save = database.templateVersions.save.bind(database.templateVersions);
    const spy = vi
      .spyOn(database.templateVersions, 'save')
      .mockImplementation(async (...args) => {
        await held;
        return save(...args);
      });
    const hire = app.ceo.hiring.approveStaff('staff-1');
    await eventually(() => expect(spy).toHaveBeenCalled());

    const move = app.ceo.projects.updateProject(projectId, {
      rootDirectory: next,
    });
    // Statements run in turn: a move that didn't wait is stored after this
    await database.workers.list();
    release();
    await Promise.all([hire, move]);

    expect(await storedFolders(app)).toEqual(new Set([next]));
    for (const worker of app.office.getActiveWorkers().values()) {
      expect(worker.getConfig().root_directory).toBe(next);
    }
  });

  it('is refused to a folder that is not there', async () => {
    const app = await boot();
    const { projectId, old } = await staffed(app);
    await app.ceo.projects.pauseProject(projectId);
    await idle(app);
    const file = path.join(base, 'file');
    fs.writeFileSync(file, '');

    for (const bad of [
      path.join(base, 'typo'),
      file,
      path.join(file, 'below'),
    ]) {
      await expect(
        app.ceo.projects.updateProject(projectId, { rootDirectory: bad })
      ).rejects.toThrow('move or copy');
    }

    expect(fs.existsSync(path.join(base, 'typo'))).toBe(false);
    expect(app.office.getProject(projectId)?.rootDirectory).toBe(old);
    expect(await storedFolders(app)).toEqual(new Set([old]));
  });

  it('is refused into or around another project, as a new one is', async () => {
    const app = await boot();
    const { projectId, old } = await staffed(app);
    const inner = folder('old/packages/site');
    const submit = (rootDirectory: string) =>
      app.ceo.projects.submitProject({ description: 'Another', rootDirectory });

    await expect(submit(inner)).rejects.toThrow("can't be nested");
    await expect(submit(folder('.'))).rejects.toThrow(projectId);
    // Beside it, also where the name begins the same
    const beside = await submit(folder('old-site'));

    await app.ceo.projects.pauseProject(beside.projectId);
    await idle(app);
    const move = (id: string, rootDirectory: string) =>
      app.ceo.projects.updateProject(id, { rootDirectory });
    await expect(move(beside.projectId, inner)).rejects.toThrow(
      "can't be nested"
    );

    // Its own folder doesn't count against a project
    await app.ceo.projects.pauseProject(projectId);
    await idle(app);
    await move(projectId, inner);
    await move(projectId, old);
  });

  it('takes the workers along, also after a restart', async () => {
    const app = await boot();
    const { projectId, old } = await staffed(app);
    await write(app, projectId, 'before.txt');
    await written(old, 'before.txt');
    await app.ceo.projects.pauseProject(projectId);
    await idle(app);
    const next = folder('new');
    // Or the templates and playbooks of the old folder stay watched
    const positions = vi.spyOn(config.positions, 'release');
    const playbooks = vi.spyOn(config.playbooks, 'release');

    await app.ceo.projects.updateProject(projectId, { rootDirectory: next });

    expect(positions).toHaveBeenCalledWith(old);
    expect(playbooks).toHaveBeenCalledWith(old);

    expect(await storedFolders(app)).toEqual(new Set([next]));
    for (const worker of app.office.getActiveWorkers().values()) {
      expect(worker.getConfig().root_directory).toBe(next);
    }
    await app.ceo.projects.resumeProject(projectId);
    // The worker that runs has its tools for the new folder
    await write(app, projectId, 'after.txt');
    await written(next, 'after.txt');
    expect(fs.existsSync(path.join(old, 'after.txt'))).toBe(false);

    await app.stop();
    const again = await boot();
    await write(again, projectId, 'restart.txt');
    await written(next, 'restart.txt');
    expect(fs.existsSync(path.join(old, 'restart.txt'))).toBe(false);
  });

  it('moves every worker or none', async () => {
    const app = await boot();
    const { projectId, old } = await staffed(app);
    await app.ceo.projects.pauseProject(projectId);
    const save = WorkerRepository.prototype.saveConfig;
    let calls = 0;
    const spy = vi
      .spyOn(WorkerRepository.prototype, 'saveConfig')
      .mockImplementation(function (this: WorkerRepository, ...args) {
        if (++calls === 2) return Promise.reject(new Error('disk full'));
        return save.apply(this, args);
      });

    await expect(
      app.ceo.projects.updateProject(projectId, {
        rootDirectory: folder('new'),
      })
    ).rejects.toThrow('disk full');
    spy.mockRestore();

    expect(app.office.getProject(projectId)?.rootDirectory).toBe(old);
    const database = app.office.getDatabase();
    expect((await database.projects.get(projectId))?.rootDirectory).toBe(old);
    expect(await storedFolders(app)).toEqual(new Set([old]));
    for (const worker of app.office.getActiveWorkers().values()) {
      expect(worker.getConfig().root_directory).toBe(old);
    }
  });

  it('keeps workers of one that came to reach the office from working', async () => {
    const app = await boot();
    const { projectId } = await staffed(app);
    const good = folder('good');
    const coder = coders(app)[0]!.address;
    // As a project from before: nothing new can be given such a folder
    app.office.getProject(projectId)!.rootDirectory = fs.realpathSync(base);
    await app.office.saveProject(projectId);
    await app.stop();

    const again = await boot();
    // Sent to a worker that isn't brought back, so it waits
    await write(again, projectId, 'held.txt', coder);
    await idle(again);
    expect(fs.existsSync(path.join(base, 'held.txt'))).toBe(false);
    await expect(again.ceo.projects.resumeProject(projectId)).rejects.toThrow(
      'is held back'
    );

    await again.ceo.projects.updateProject(projectId, { rootDirectory: good });
    await again.ceo.projects.resumeProject(projectId);
    // The message that waited is answered, in the new folder
    await written(good, 'held.txt');
  });

  it('tells what office files a folder holds before it takes it', async () => {
    const app = await boot();
    const { projectId } = await staffed(app);
    await app.ceo.projects.pauseProject(projectId);
    await idle(app);
    const next = folder('new');
    fs.mkdirSync(path.join(next, '.ai-office/positions'), { recursive: true });
    fs.writeFileSync(path.join(next, '.ai-office/positions/coder.yaml'), 'x');
    fs.writeFileSync(path.join(next, '.ai-office/checks.yaml'), '');
    const details = [
      { path: '.ai-office/positions/coder.yaml', message: 'position template' },
      { path: '.ai-office/checks.yaml', message: 'checks' },
    ];

    await expect(
      app.ceo.projects.submitProject({ description: 'x', rootDirectory: next })
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', details });
    await expect(
      app.ceo.projects.updateProject(projectId, { rootDirectory: next })
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED', details });
    expect(app.ceo.projects.listProjects()).toHaveLength(1);

    const moved = await app.ceo.projects.updateProject(
      projectId,
      { rootDirectory: next },
      { acceptOfficeFiles: true }
    );
    expect(moved.rootDirectory).toBe(next);
  });

  it('brings along at start workers an earlier move left behind', async () => {
    const app = await boot();
    const { projectId } = await staffed(app);
    const next = folder('new');
    // As a move left the office before: the project alone
    const project = app.office.getProject(projectId)!;
    project.rootDirectory = next;
    await app.office.saveProject(projectId);
    await app.stop();

    const again = await boot();

    expect(await storedFolders(again)).toEqual(new Set([next]));
    await write(again, projectId, 'after.txt');
    await written(next, 'after.txt');
  });
});

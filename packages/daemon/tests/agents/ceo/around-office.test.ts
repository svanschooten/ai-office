/** A project from before whose folder reaches the office's own. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import type { ProjectStatus } from '@svanschooten/ai-office-core/types';
import { createOffice, OfficeApp } from '../../../src/composition';
import { diagnose } from '../../../src/doctor';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { stubEmbedder } from '../../../../../tests/helpers/office';

describe("a project that reaches the office's folder", () => {
  let base: string;
  let config: OfficeConfig;
  let apps: OfficeApp[];

  beforeEach(() => {
    base = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-around-'))
    );
    config = loadOfficeConfig({ home: path.join(base, 'office'), env: {} });
    config.server.port = 0;
    apps = [];
  });

  afterEach(async () => {
    for (const app of apps) await app.stop().catch(() => undefined);
    fs.rmSync(base, { recursive: true, force: true });
  });

  const boot = async () => {
    const app = createOffice(config, {
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
    });
    apps.push(app);
    await app.start();
    return app;
  };

  const folder = (name: string) => {
    const full = path.join(base, name);
    fs.mkdirSync(full, { recursive: true });
    return full;
  };

  const save = async (
    app: OfficeApp,
    id: string,
    status: ProjectStatus,
    rootDirectory: string
  ) => {
    const now = new Date().toISOString();
    await app.office.getDatabase().projects.save({
      id,
      name: id,
      description: '',
      status,
      rootDirectory,
      pausedFrom: status === 'paused' ? 'executing' : undefined,
      createdAt: now,
      updatedAt: now,
    });
  };

  const notices = async (app: OfficeApp) =>
    (await app.office.getDatabase().messages.mailbox('user')).filter(
      m => m.metadata?.['aroundOfficeProject'] !== undefined
    );
  const open = async (app: OfficeApp) =>
    (await notices(app))
      .filter(m => m.status !== 'completed')
      .map(m => m.projectId)
      .sort();
  const status = (app: OfficeApp, id: string) =>
    app.office.getProject(id)?.status;

  /** An office with such projects from before, started again. */
  const withOldProjects = async (crashed = false) => {
    const first = await boot();
    fs.symlinkSync(base, path.join(folder('links'), 'up'));
    await save(first, 'executing', 'executing', base);
    await save(first, 'planning', 'planning', path.join(base, 'links', 'up'));
    await save(first, 'proposed', 'proposed', base);
    await save(first, 'paused', 'paused', path.join(base, 'office', 'inner'));
    await save(first, 'completed', 'completed', base);
    await save(first, 'failed', 'failed', base);
    await save(first, 'archived', 'archived', base);
    await save(first, 'fine', 'executing', folder('fine'));
    await first.stop();
    if (crashed) {
      const stopped = createOffice(config, { embeddings: stubEmbedder() });
      await stopped.office.getDatabase().initializeSchema();
      await stopped.office.getDatabase().state.set('running', '1');
      await stopped.office.getDatabase().close();
    }
    return boot();
  };

  const HELD = [
    'completed',
    'executing',
    'failed',
    'paused',
    'planning',
    'proposed',
  ];

  it('is paused at start and told of once', async () => {
    const app = await withOldProjects();

    for (const id of ['executing', 'planning', 'proposed']) {
      expect(status(app, id)).toBe('paused');
      expect(app.office.getProject(id)?.pauseReason).toBe('office_folder');
    }
    expect(status(app, 'paused')).toBe('paused');
    expect(status(app, 'completed')).toBe('completed');
    expect(status(app, 'failed')).toBe('failed');
    expect(status(app, 'archived')).toBe('archived');
    expect(status(app, 'fine')).toBe('executing');
    expect(await open(app)).toEqual(HELD);
    const [notice] = await notices(app);
    expect(notice!.markdown).toContain('ai-office office doctor');
    expect(notice!.markdown).toContain('PATCH /api/v1/projects/');

    await app.stop();
    const again = await boot();
    expect(await notices(again)).toHaveLength(HELD.length);
    // No prompt to resume what can't be
    const resumable = (await again.ceo.inbox.listInbox())
      .filter(item => item.id.startsWith('resume-'))
      .map(item => item.projectId);
    expect(resumable).not.toContain('executing');
    expect(resumable).not.toContain('paused');
  });

  it('refuses to take up its work again', async () => {
    const app = await withOldProjects();

    for (const id of ['executing', 'planning', 'proposed', 'paused']) {
      await expect(app.ceo.projects.resumeProject(id)).rejects.toThrow(
        'is held back'
      );
      expect(status(app, id)).toBe('paused');
    }
    await expect(app.ceo.projects.resumeProject('failed')).rejects.toThrow(
      'is held back'
    );
    await expect(app.ceo.projects.reEvaluateProject('failed')).rejects.toThrow(
      'is held back'
    );
    expect(status(app, 'failed')).toBe('failed');
  });

  it('refuses its team before anything says it was approved', async () => {
    const app = await withOldProjects();
    app.office.getProject('proposed')!.teamId = 'team-proposed';
    await app.office.saveTeam('team-proposed', {
      projectId: 'proposed',
      status: 'proposed',
      analysis: { team_composition: [{ position_id: 'coder', count: 1 }] },
    } as Parameters<typeof app.office.saveTeam>[1]);

    await expect(app.ceo.hiring.approveTeam('team-proposed')).rejects.toThrow(
      'is held back'
    );
    const events = await app.office.getDatabase().events.list();
    expect(events.map(e => e.type)).not.toContain('team.approved');
  });

  /** As a folder, or a link on the way to it, changed outside the office. */
  const movedOutside = async (app: OfficeApp, to: string) => {
    app.office.getProject('executing')!.rootDirectory = to;
    await app.office.saveProject('executing');
    await app.stop();
    return boot();
  };

  it('closes the notice of one that no longer does, and tells again', async () => {
    const first = await withOldProjects();

    const fine = await movedOutside(first, folder('elsewhere'));
    expect(await open(fine)).not.toContain('executing');
    expect(await open(fine)).toContain('planning');

    const again = await movedOutside(fine, base);
    expect(await open(again)).toContain('executing');
    expect(
      (await notices(again)).filter(m => m.projectId === 'executing')
    ).toHaveLength(2);
  });

  it('tells doctor of workers left behind near it', async () => {
    const app = await withOldProjects();
    const left = path.join(base, 'office', 'left');
    await app.office.getDatabase().workers.saveConfig({
      id: 'worker-ada-1',
      name: 'Ada',
      position: 'coder',
      current_project: 'fine',
      root_directory: left,
    } as Parameters<
      ReturnType<typeof app.office.getDatabase>['workers']['saveConfig']
    >[0]);

    const found = await diagnose({
      home: config.paths.home,
      env: {},
      database: app.office.getDatabase(),
    });

    const told = found.find(c => c.name === 'folder of fine')?.message;
    expect(told).toContain(`Workers still work in ${left}`);
    expect(told).toContain('Restart the daemon');
  });

  // Root looks into any folder
  for (const [what, part] of [
    ['it', ''],
    ['its .ai-office', '.ai-office'],
    ['its templates', path.join('.ai-office', 'positions')],
  ] as const) {
    it.skipIf(process.getuid?.() === 0)(
      `starts when ${what} cannot be looked at`,
      async () => {
        const first = await boot();
        const root = folder('locked/project');
        await save(first, 'gone', 'executing', root);
        await first.stop();
        fs.mkdirSync(path.join(root, part), { recursive: true });
        const locked = part === '' ? folder('locked') : path.join(root, part);
        fs.chmodSync(locked, 0o000);
        try {
          const app = await boot();
          expect(status(app, 'gone')).toBe('executing');
        } finally {
          fs.chmodSync(locked, 0o700);
        }
      }
    );
  }

  // Root looks into any folder
  it.skipIf(process.getuid?.() === 0)(
    'keeps the inbox when a project folder cannot be looked at',
    async () => {
      const app = await boot();
      const locked = folder('locked');
      await save(app, 'gone', 'executing', folder('locked/project'));
      await app.stop();
      const again = await boot();
      fs.chmodSync(locked, 0o000);
      try {
        await expect(again.ceo.inbox.listInbox()).resolves.toBeInstanceOf(
          Array
        );
      } finally {
        fs.chmodSync(locked, 0o700);
      }
    }
  );

  it('hires no staff', async () => {
    const app = await withOldProjects();
    const database = app.office.getDatabase();
    app.office.getProject('paused')!.teamId = 'team-paused';
    await app.office.saveTeam('team-paused', {
      projectId: 'paused',
      status: 'active',
      analysis: {},
    } as Parameters<typeof app.office.saveTeam>[1]);
    await database.staffRequests.add({
      id: 'staff-1',
      projectId: 'paused',
      positionId: 'coder',
      count: 1,
      reason: 'help',
      requestedBy: 'ceo',
      lead: false,
    });

    await expect(app.ceo.hiring.approveStaff('staff-1')).rejects.toThrow(
      'is held back'
    );
    expect((await database.staffRequests.get('staff-1'))?.status).toBe(
      'proposed'
    );
  });

  it('is told of as such after a crash too', async () => {
    const app = await withOldProjects(true);

    expect(app.office.getProject('executing')?.pauseReason).toBe(
      'office_folder'
    );
    const inbox = await app.office.getDatabase().messages.mailbox('user');
    expect(
      inbox
        .filter(m => m.subject === 'Project paused after a crash')
        .map(m => m.projectId)
    ).toEqual(['fine']);
  });

  it('can be read, archived and deleted', async () => {
    const app = await withOldProjects();

    expect(app.ceo.projects.getProject('paused')).toBeDefined();
    await app.ceo.projects.archiveProject('completed');
    await app.ceo.projects.deleteProject('paused');

    expect(status(app, 'completed')).toBe('archived');
    expect(status(app, 'paused')).toBeUndefined();
    expect(await open(app)).toEqual(
      HELD.filter(id => id !== 'completed' && id !== 'paused')
    );
  });

  it('is taken up again once moved', async () => {
    const app = await withOldProjects();

    // Another folder that reaches it is no way out
    await app.ceo.projects.updateProject('executing', {
      rootDirectory: folder('office/another'),
    });
    expect(await open(app)).toContain('executing');

    await app.ceo.projects.updateProject('executing', {
      rootDirectory: folder('moved'),
    });
    expect(await open(app)).not.toContain('executing');
    await app.ceo.projects.resumeProject('executing');
    expect(status(app, 'executing')).toBe('executing');
  });
});

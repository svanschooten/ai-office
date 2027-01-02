/** Save points of a project, and taking it back to one (ADR-029). */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { NO_EVENTS } from '@svanschooten/ai-office-core/events';
import { SavePoints } from '../../../src/runtime/save-points/service';
import { createOffice, OfficeApp } from '../../../src/composition';
import { ExecutionService } from '../../../src/runtime/execution/service';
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

describe('save points of a project', { timeout: 30_000 }, () => {
  let base: string;
  /** The office's own; projects are beside it. */
  let home: string;
  let config: OfficeConfig;
  let backend: FakeBackend;
  let apps: OfficeApp[];

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-back-'));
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

  const idle = (app: OfficeApp) =>
    eventually(() => expect(app.ceo.getStatus().scheduler.running).toEqual([]));

  let root: string;
  const put = (name: string, text: string) =>
    fs.writeFileSync(path.join(root, name), text);
  const read = (name: string) => fs.readFileSync(path.join(root, name), 'utf8');

  /** A project whose plan is approved, paused before its team did anything. */
  const begun = async (app: OfficeApp) => {
    root = folder('site');
    put('index.html', 'first\n');
    const { projectId } = await app.ceo.projects.submitProject({
      description: 'Build a site',
      rootDirectory: root,
    });
    const status = () => app.office.getProject(projectId)?.status;
    await eventually(() => expect(status()).toBe('proposed'));
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => expect(status()).toBe('awaiting_plan_approval'));
    await idle(app);
    await app.ceo.projects.approveProjectPlan(projectId);
    await app.ceo.projects.pauseProject(projectId);
    await idle(app);
    return projectId;
  };

  const actors = (app: OfficeApp, projectId: string) => {
    const configs = Array.from(app.office.getActiveWorkers().values()).map(w =>
      w.getConfig()
    );
    const of = (position: string) => ({
      projectId,
      workerId: configs.find(c => c.position === position)!.id,
    });
    return { lead: of('project-manager'), coder: of('coder') };
  };

  const savePoints = (app: OfficeApp, id: string) =>
    app.ceo.savePoints!.list(id);

  /** The coder does a task, and the manager accepts it. */
  const finish = async (
    app: OfficeApp,
    projectId: string,
    title: string,
    work: () => void
  ) => {
    const { lead, coder } = actors(app, projectId);
    const { board } = app.ceo;
    const before = (await savePoints(app, projectId)).length;
    const { id } = await board.create(lead, {
      title,
      description: title,
      definitionOfDone: 'It is there',
      owner: coder.workerId,
    });
    await board.start(coder, id);
    work();
    await board.submit(coder, id, `Made ${title}`);
    await board.update(lead, id, { status: 'done' });
    await eventually(async () =>
      expect(await savePoints(app, projectId)).toHaveLength(before + 1)
    );
    return id;
  };

  const statuses = async (app: OfficeApp, id: string) =>
    Object.fromEntries(
      (await app.ceo.board.list(id)).map(t => [t.id, t.status])
    );
  const back = async (app: OfficeApp, id: string, to: string) => {
    const { version } = await app.ceo.savePoints!.preview(id, to);
    return app.ceo.projects.restoreProject(id, to, version);
  };

  it('are made when the plan is approved and a task is accepted', async () => {
    const app = await boot();
    const id = await begun(app);
    expect(await savePoints(app, id)).toMatchObject([
      { id: 'S1', reason: 'start', files: 1 },
    ]);
    await finish(app, id, 'the page', () => put('index.html', 'second\n'));
    expect(await savePoints(app, id)).toMatchObject([
      { id: 'S1' },
      { id: 'S2', reason: 'task', taskId: 'T1' },
    ]);
    put('extra.txt', 'mine\n');
    expect(await app.ceo.savePoints!.changes(id, {})).toMatchObject({
      from: 'S1',
      count: 2,
      added: 2,
      removed: 1,
    });
    const between = await app.ceo.savePoints!.changes(id, {
      from: 'S1',
      to: 'S2',
      patch: true,
    });
    expect(between).toMatchObject({ to: 'S2', count: 1 });
    expect(between.patch).toContain('+second');
  });

  it('bring back the files and the board, and that can be undone', async () => {
    const app = await boot();
    const id = await begun(app);
    const { lead, coder } = actors(app, id);
    await finish(app, id, 'the page', () => put('index.html', 'second\n'));
    await finish(app, id, 'the style', () => put('style.css', 'a {}\n'));
    const { board } = app.ceo;
    const task = (title: string) => ({
      title,
      description: title,
      definitionOfDone: 'done',
      owner: coder.workerId,
    });
    await board.create(lead, task('going on'));
    await board.start(coder, 'T3');
    await board.create(lead, task('called off'));
    await board.cancel(id, 'T4');
    put('mine.txt', 'my own\n');

    const preview = await app.ceo.savePoints!.preview(id, 'S2');
    expect(preview.changes.files).toEqual([
      { path: 'mine.txt', change: 'removed', added: 0, removed: 1 },
      { path: 'style.css', change: 'removed', added: 0, removed: 1 },
    ]);
    expect(preview.tasks).toEqual([
      { id: 'T2', title: 'the style', from: 'done', to: 'todo' },
      { id: 'T3', title: 'going on', from: 'in_progress', to: 'todo' },
    ]);
    const restored = await app.ceo.projects.restoreProject(
      id,
      's2',
      preview.version
    );
    expect(restored).toMatchObject({
      savePoint: { id: 'S2' },
      before: { id: 'S4', reason: 'before_restore', restored: 'S2' },
      files: 2,
    });
    expect(read('index.html')).toBe('second\n');
    expect(fs.existsSync(path.join(root, 'style.css'))).toBe(false);
    expect(await statuses(app, id)).toEqual({
      T1: 'done',
      T2: 'ready',
      T3: 'ready',
      T4: 'cancelled',
    });
    const again = (await board.list(id)).find(t => t.id === 'T2')!;
    expect(again.note).toContain('went back');
    // The board in project.md is the one of now, not of then
    expect(read('.ai-office/project.md')).toContain('the style');
    const mail = await app.office
      .getDatabase()
      .messages.mailbox(`pm:${id}`)
      .then(async own => [
        ...own,
        ...(await app.office
          .getDatabase()
          .messages.mailbox(`worker:${lead.workerId}`)),
      ]);
    const told = mail.find(m => m.subject.includes('went back'));
    expect(told?.markdown).toContain('- T2 the style (was done)');

    // Undone: the files are there again, so the work is done again
    await back(app, id, 'S4');
    expect(read('style.css')).toBe('a {}\n');
    expect(read('mine.txt')).toBe('my own\n');
    expect(await statuses(app, id)).toMatchObject({ T1: 'done', T2: 'done' });
    // That is no newly accepted task
    await new Promise(resolve => setTimeout(resolve, 50));
    expect((await savePoints(app, id)).map(p => p.reason)).toEqual([
      'start',
      'task',
      'task',
      'before_restore',
      'before_restore',
    ]);
  });

  it('ask again for what waited then, and take back old news', async () => {
    const app = await boot();
    const id = await begun(app);
    const { lead, coder } = actors(app, id);
    const { board } = app.ceo;
    const { messages } = app.office.getDatabase();
    const make = (title: string) =>
      board.create(lead, {
        title,
        description: title,
        definitionOfDone: 'done',
        owner: coder.workerId,
      });
    for (const title of ['handed in', 'stuck']) {
      const { id: task } = await make(title);
      await board.start(coder, task);
    }
    await board.submit(coder, 'T1', 'All of it is there');
    await board.block(coder, 'T2', 'No key');
    await finish(app, id, 'the page', () => put('index.html', 'second\n'));
    // Decided on since, and one more is on its way to the manager
    await board.update(lead, 'T1', { status: 'done' });
    await eventually(async () =>
      expect(await savePoints(app, id)).toHaveLength(3)
    );
    await make('later');
    await board.start(coder, 'T4');
    await board.submit(coder, 'T4', 'Also there');
    put('index.html', 'third\n');

    const { tasks } = await back(app, id, 'S2');
    expect(tasks.map(t => [t.id, t.from, t.to])).toEqual([
      ['T1', 'done', 'review'],
      ['T2', 'blocked', 'todo'],
      ['T4', 'review', 'todo'],
    ]);
    expect(await statuses(app, id)).toEqual({
      T1: 'review',
      T2: 'ready',
      T3: 'done',
      T4: 'ready',
    });
    const waiting = (await messages.forProject(id)).filter(
      m => m.status === 'pending' && m.from !== 'ceo'
    );
    const told = waiting.find(m => m.subject.includes('went back'));
    expect(told?.markdown).toContain('T1 handed in waits for your review');
    expect(told?.markdown).toContain('All of it is there');
    // T3 is as it was, and so is what was said of it
    const about = waiting.map(m => m.metadata?.['taskId']);
    expect(about.filter(Boolean)).toEqual(['T3']);
  });

  it('are refused unless the project is paused, clear and as it was shown', async () => {
    const app = await boot();
    const id = await begun(app);
    await finish(app, id, 'the page', () => put('index.html', 'second\n'));
    const { version } = await app.ceo.savePoints!.preview(id, 'S1');

    put('index.html', 'third\n');
    const restore = (to = 'S1', shown = version) =>
      app.ceo.projects.restoreProject(id, to, shown);
    await expect(restore()).rejects.toThrow('changed since you were shown');
    await expect(restore('S9')).rejects.toThrow('S9');
    expect(read('index.html')).toBe('third\n');

    put('index.html', 'second\n');
    app.office.getProject(id)!.status = 'executing';
    await expect(restore()).rejects.toThrow('Pause the project');
    app.office.getProject(id)!.status = 'completed';
    await expect(restore()).rejects.toThrow('only a paused project');
    app.office.getProject(id)!.status = 'paused';
    expect(await savePoints(app, id)).toHaveLength(2);

    // What isn't saved and would be written over
    fs.rmSync(path.join(root, 'index.html'));
    put('.gitignore', 'index.html\n');
    await app.ceo.savePoints!.preview(id, 'S1');
    put('index.html', 'ignored\n');
    await expect(back(app, id, 'S1')).rejects.toThrow('index.html');
    expect(read('index.html')).toBe('ignored\n');
  });

  it('hold the same when the files were looked at before the first', async () => {
    const app = await boot();
    root = folder('site');
    folder('site/data');
    folder('site/lib');
    put('index.html', 'first\n');
    put('data/mine.csv', 'mine\n');
    put('lib/l.js', 'x\n');
    const { projectId: id } = await app.ceo.projects.submitProject({
      description: 'Build a site',
      rootDirectory: root,
    });
    const look = async () => {
      const { entries } = await app.ceo.savePoints!.folder(id, {});
      return entries.map(e => e.path).filter(file => file !== '.ai-office');
    };
    expect(await look()).toEqual(['data', 'lib', 'index.html']);

    put('.gitignore', 'data/\n');
    execFileSync('git', ['init', '-q'], { cwd: path.join(root, 'lib') });
    expect(await look()).toEqual(['.gitignore', 'index.html']);
    await app.ceo.savePoints!.save(id, { reason: 'start' });
    const [first] = await savePoints(app, id);
    expect(first!.leftOut).toEqual([{ path: 'lib/', why: 'repository' }]);

    // Later ones go on from it: what it has stays in them
    put('.gitignore', 'data/\nindex.html\n');
    expect(await look()).toEqual(['.gitignore', 'index.html']);
  });

  it('name what stays, and the way back when it fails halfway', async () => {
    const app = await boot();
    root = folder('site');
    folder('site/data');
    put('.gitignore', 'data/\n');
    put('data/mine.csv', 'mine\n');
    const id = await begun(app);
    await finish(app, id, 'the page', () => {
      put('.gitignore', '');
      put('index.html', 'second\n');
    });
    const seen = await app.ceo.savePoints!.preview(id, 'S1');
    expect(seen).toMatchObject({ stays: ['data/mine.csv'], staysCount: 1 });
    expect(seen.changes.files.map(f => f.path)).toEqual([
      '.gitignore',
      'index.html',
    ]);

    const failing = vi
      .spyOn(app.ceo.board, 'takeBack')
      .mockRejectedValueOnce(new Error('disk full'));
    app.office.getProject(id)!.status = 'paused';
    await expect(back(app, id, 'S1')).rejects.toThrow(
      /did not finish.*save point S3.*disk full/
    );
    failing.mockRestore();
    await back(app, id, 'S1');
    expect(await statuses(app, id)).toEqual({ T1: 'ready' });
    expect(read('data/mine.csv')).toBe('mine\n');
  });

  it('finish at the next start when the office was stopped halfway', async () => {
    const first = await boot();
    const id = await begun(first);
    await finish(first, id, 'the page', () => put('index.html', 'second\n'));
    // As a stop in between leaves it: begun, and the board still as it was
    await first.office.getDatabase().state.set(`restoring:${id}`, 'S1');
    await first.stop();

    const second = await boot();
    expect(read('index.html')).toBe('first\n');
    expect(await statuses(second, id)).toEqual({ T1: 'ready' });
    expect(await second.office.getDatabase().state.get(`restoring:${id}`)).toBe(
      ''
    );
    expect(await savePoints(second, id)).toHaveLength(3);
  });

  it('keep the first and the newest ones', async () => {
    const app = await boot();
    const id = await begun(app);
    const few = new SavePoints({
      folder: path.join(home, 'save-points'),
      database: app.office.getDatabase(),
      events: NO_EVENTS,
      project: () => app.office.getProject(id),
      takeBack: async () => [],
      keep: 2,
    });
    for (const text of ['2', '3', '4', '5']) {
      put('index.html', text);
      await few.save(id, { reason: 'task', taskId: 'T1' });
    }
    expect((await few.list(id)).map(p => p.id)).toEqual(['S1', 'S4', 'S5']);
    expect((await few.changes(id, { to: 'S4', patch: true })).patch).toContain(
      '+4'
    );
  });

  it('say what a changed .gitignore hides, and notify of it when asked', async () => {
    const app = await boot();
    const id = await begun(app);
    const { kinds } = app.ceo.globalConfig.notifications;
    const notices = async () =>
      (await app.ceo.notifications.read()).items.filter(
        ({ kind }) => kind === 'gitignore'
      );
    expect(kinds.gitignore).toBeUndefined();
    await finish(app, id, 'the page', () => {
      put('.gitignore', 'dist/\n');
      fs.mkdirSync(path.join(root, 'dist'));
      put('dist/page.js', 'x');
    });
    await eventually(async () =>
      expect(await savePoints(app, id)).toHaveLength(2)
    );
    const hides = {
      changed: ['.gitignore'],
      hidden: [{ path: 'dist/', files: 1 }],
      count: 1,
    };
    const all = await app.ceo.savePoints!.list(id);
    expect(all.map(p => p.ignored)).toEqual([undefined, hides]);
    const changes = (options: { from?: string; to?: string; file?: string }) =>
      app.ceo.savePoints!.changes(id, options);
    expect((await changes({})).ignored).toEqual(hides);
    expect((await changes({ to: 'S2' })).ignored).toEqual(hides);
    expect((await changes({ from: 'S2' })).ignored).toBeUndefined();
    expect((await changes({ file: '.gitignore' })).ignored).toBeUndefined();

    kinds.gitignore = true;
    // Told already, had it been on: only a new change counts
    await finish(app, id, 'the style', () => put('style.css', 'x'));
    await eventually(async () =>
      expect(await savePoints(app, id)).toHaveLength(3)
    );
    await finish(app, id, 'the script', () => put('.gitignore', '*.css\n'));
    await eventually(async () => expect(await notices()).toHaveLength(1));
    const inbox = await app.office.getDatabase().getInbox();
    const notice = inbox.find(m => m.subject.startsWith('A .gitignore of'));
    expect(notice?.markdown).toContain('Changed before save point S4');
    kinds.gitignore = false;
  });

  it('still send the notice of a switch from before 0.9.0 with no way to tell', async () => {
    const app = await boot();
    const id = await begun(app);
    const { kinds, ways } = app.ceo.globalConfig.notifications;
    Object.assign(ways, { popup: false, sound: false });
    kinds.gitignore = true;
    await finish(app, id, 'the page', () => put('.gitignore', 'dist/\n'));
    await eventually(async () =>
      expect(
        (await app.office.getDatabase().getInbox()).map(m => m.subject)
      ).toContainEqual(expect.stringMatching(/^A \.gitignore of/))
    );
    Object.assign(ways, { popup: true });
    kinds.gitignore = false;
  });

  it('go with a deleted project, and say why there are none', async () => {
    const app = await boot();
    const id = await begun(app);
    const saved = path.join(home, 'save-points', `${id}.git`);
    expect(fs.existsSync(saved)).toBe(true);
    // Nothing the daemon gives a program finds git now
    const PATH = process.env['PATH'];
    process.env['PATH'] = folder('empty');
    try {
      await finish(app, id, 'the page', () => put('index.html', 'second\n'));
    } finally {
      process.env['PATH'] = PATH;
    }
    const [, failed] = await savePoints(app, id);
    expect(failed!.error).toContain('need git');
    await expect(app.ceo.savePoints!.preview(id, 'S2')).rejects.toThrow(
      'has no files'
    );

    await app.ceo.projects.deleteProject(id);
    expect(fs.existsSync(saved)).toBe(false);
    expect(await app.office.getDatabase().savePoints.list(id)).toEqual([]);
  });
});

/** A project's work in the user's own git (ADR-035). */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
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

describe('the work of a project in your own git', { timeout: 30_000 }, () => {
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

  let repo: string;
  let root: string;
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  const put = (name: string, text: string) =>
    fs.writeFileSync(path.join(root, name), text);

  /** A project whose plan is approved, paused before its team did anything. */
  const begun = async (app: OfficeApp) => {
    repo = folder('repo');
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Ada');
    git('config', 'user.email', 'ada@example.com');
    root = folder('repo/site');
    put('index.html', 'first\n');
    put('mine.txt', 'committed\n');
    git('add', '.');
    git('commit', '-qm', 'Mine');
    // Not committed yet when the project begins
    put('mine.txt', 'half done\n');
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
  const BRANCH = 'ai-office/site';
  const nothing = { branch: undefined, files: undefined };

  it('commits what the user was shown, on a branch of its own', async () => {
    const app = await boot();
    const id = await begun(app);
    const own = app.ceo.git;
    await expect(own.preview(id, nothing)).rejects.toThrow('nothing to commit');

    put('index.html', 'second\n');
    put('new.html', 'new\n');
    put('mine.txt', 'half done, and the team too\n');
    put('.env', 'KEY=1');
    const before = git('status', '--porcelain');
    const shown = await own.preview(id, nothing);
    expect(shown).toMatchObject({
      branch: BRANCH,
      isNew: true,
      onto: git('rev-parse', 'main'),
      author: 'Ada <ada@example.com>',
      files: [
        { path: 'index.html', change: 'changed' },
        { path: 'mine.txt', change: 'changed', yours: true },
        { path: 'new.html', change: 'added' },
      ],
      count: 3,
      leftOut: [{ path: '.env', why: 'secret' }],
      working: false,
    });
    expect(shown.files[0]).not.toHaveProperty('yours');
    expect(shown.message).toMatch(/^Site\n\nAssisted-by: AI\.Office \d/);
    expect(shown.message).toContain('Office-Project: Site');
    expect(shown.message).not.toContain('Signed-off-by');
    expect(shown.message).not.toContain(os.hostname());
    // Showing it makes nothing
    expect(git('branch', '--list', BRANCH)).toBe('');

    // Another file than was shown
    const files = ['index.html', 'new.html'];
    const chosen = await own.preview(id, { files });
    put('new.html', 'newer\n');
    const agreed = {
      files,
      message: 'Pages\r\n\u001b',
      version: chosen.version,
    };
    await expect(own.commit(id, agreed)).rejects.toThrow('changed since');
    const { version } = await own.preview(id, { files });
    await expect(own.commit(id, { message: 'All', version })).rejects.toThrow(
      'changed since'
    );

    const made = await own.commit(id, { ...agreed, version });
    expect(made).toMatchObject({
      id: 'C1',
      branch: BRANCH,
      title: 'Pages',
      files: 2,
    });
    expect(git('rev-parse', BRANCH)).toBe(made.commit);
    expect(git('show', `${BRANCH}:site/new.html`)).toBe('newer');
    expect(git('show', `${BRANCH}:site/mine.txt`)).toBe('committed');
    expect(git('log', '-1', '--format=%an %B', BRANCH)).toBe('Ada Pages');
    // The user's own branch, index and files are as they were
    expect(git('status', '--porcelain')).toBe(before);
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');

    // The next one goes on top, also when yours went on
    git('commit', '-q', '--allow-empty', '-m', 'Later');
    put('index.html', 'third\n');
    const next = await own.preview(id, { files });
    expect(next).toMatchObject({ isNew: false, onto: made.commit, count: 1 });
    await own.commit(id, { files, message: 'More', version: next.version });
    expect(git('rev-parse', `${BRANCH}^`)).toBe(made.commit);
    expect((await own.list(id)).map(c => c.id)).toEqual(['C1', 'C2']);
    const events = await app.office
      .getDatabase()
      .events.list({ types: ['project.committed'] });
    expect(events).toHaveLength(2);
  });

  it("stays off the user's own branches and work", async () => {
    const app = await boot();
    const id = await begun(app);
    const own = app.ceo.git;
    put('index.html', 'second\n');
    const refused = async (choice: object, why: string) =>
      expect(own.preview(id, choice)).rejects.toThrow(why);
    await refused({ branch: 'main' }, "didn't make it");
    await refused({ branch: '-f' }, 'name');
    await refused({ files: ['other.html'] }, "didn't change other.html");

    const files = ['index.html'];
    const { version } = await own.preview(id, { files });
    await own.commit(id, { files, message: 'Work', version });
    put('index.html', 'third\n');
    git('stash', '-q');
    git('checkout', '-q', BRANCH);
    await refused({ files }, 'You are on the branch');
    fs.writeFileSync(path.join(root, 'index.html'), 'by hand\n');
    git('commit', '-qam', 'By hand');
    git('checkout', '-q', 'main');
    put('index.html', 'third\n');
    await refused({ files }, 'site/index.html changed on the branch');
    expect(await own.preview(id, { files, branch: 'again' })).toMatchObject({
      isNew: true,
    });
  });

  it('leaves the sign-off out where the user says so', async () => {
    const app = await boot();
    const id = await begun(app);
    put('index.html', 'second\n');
    config.global.git.signed_off_by = true;
    await app.ceo.projects.updateProject(id, { withoutSignOff: true });
    expect((await app.ceo.git.preview(id, nothing)).message).toBe(
      'Site\n\nSigned-off-by: Ada <ada@example.com>'
    );
  });

  it('pushes a commit where the user was shown, and only there', async () => {
    const app = await boot();
    const id = await begun(app);
    const own = app.ceo.git;
    await expect(own.previewPush(id)).rejects.toThrow('no commit');
    put('index.html', 'second\n');
    const files = ['index.html'];
    const { version } = await own.preview(id, { files });
    await own.commit(id, { files, message: 'Work', version });
    await expect(own.previewPush(id)).rejects.toThrow('no remote');

    const there = folder('there.git');
    execFileSync('git', ['init', '-q', '--bare', there]);
    git('remote', 'add', 'origin', there);
    const { commit, remotes } = await own.previewPush(id);
    // The user's own commit isn't there yet either
    expect(remotes).toEqual([
      {
        name: 'origin',
        url: there,
        along: {
          count: 1,
          commits: [{ commit: git('rev-parse', 'main'), title: 'Mine' }],
        },
      },
    ]);
    git('push', '-q', 'origin', 'main');
    expect((await own.previewPush(id)).remotes[0]!.along.count).toBe(0);
    git('remote', 'set-url', '--add', '--push', 'origin', there);
    git('remote', 'set-url', '--add', '--push', 'origin', folder('second.git'));
    await expect(own.previewPush(id)).rejects.toThrow('more than one address');
    await expect(
      own.push(id, 'C1', { remote: 'origin', url: there })
    ).rejects.toThrow('more than one address');
    git('config', '--unset-all', 'remote.origin.pushurl');
    await expect(
      own.push(id, 'C1', { remote: 'origin', url: folder('other.git') })
    ).rejects.toThrow('another address');
    expect(
      await own.push(id, 'c1', { remote: 'origin', url: there })
    ).toMatchObject({
      pushedTo: there,
      pushedAt: expect.any(String),
    });
    expect(
      execFileSync('git', ['-C', there, 'rev-parse', BRANCH], {
        encoding: 'utf8',
      }).trim()
    ).toBe(commit.commit);
  });

  it('says so when the folder is in no repository', async () => {
    const app = await boot();
    const id = await begun(app);
    put('index.html', 'second\n');
    fs.rmSync(path.join(repo, '.git'), { recursive: true });
    await expect(app.ceo.git.preview(id, nothing)).rejects.toThrow('git init');
  });
});

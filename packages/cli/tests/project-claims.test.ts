/** Which project the folder a command runs in belongs to. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  createOffice,
  OfficeApp,
} from '@svanschooten/ai-office-daemon/composition';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import { ExecutionService } from '@svanschooten/ai-office-daemon/runtime/execution/service';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import { ApiClient } from '../src/api/client';
import { EXIT } from '../src/errors';
import { stubEmbedder } from '../../../tests/helpers/office';
import { eventually } from '../../../tests/helpers/eventually';
import { FakeBackend, fakeBackend } from '../../../tests/helpers/fake-backend';
import { runCli } from '../../../tests/helpers/cli';
import { officeFrom08 } from '../../../tests/helpers/office-08';

const ANALYSIS = {
  formal_name: 'Site',
  details: 'A small site',
  subprojects: [],
  team_composition: [{ position_id: 'coder', count: 1, reason: 'code' }],
  complexity_estimate: 'low',
};

describe('the project of a folder', () => {
  let home: string;
  let workspace: string;
  let backend: FakeBackend;
  let app: OfficeApp;
  let running: boolean;
  /** The project whose folder is `site`, and another one. */
  let site: string;
  let other: string;

  const at = (...parts: string[]) => path.join(workspace, ...parts);
  const run = (folder: string, args: string[], env?: NodeJS.ProcessEnv) =>
    runCli(args, { home, cwd: folder, env: env ?? {} });
  const claim = (folder: string, id: string) => {
    fs.mkdirSync(path.join(folder, '.ai-office'), { recursive: true });
    fs.writeFileSync(
      path.join(folder, '.ai-office', 'project.json'),
      JSON.stringify({ id, name: 'X', created: 'now' })
    );
    return folder;
  };
  const submit = async (folder: string): Promise<string> => {
    fs.mkdirSync(folder, { recursive: true });
    const made = await run(folder, ['project', 'create', 'A site', '--json']);
    const id = JSON.parse(made.out).projectId as string;
    // The document comes last: written after a test moved the folder, it would
    // make the old one again
    const document = path.join(folder, '.ai-office', 'project.md');
    await eventually(() => {
      expect(app.office.getProject(id)!.status).toBe('proposed');
      expect(fs.readFileSync(document, 'utf8')).toContain(ANALYSIS.details);
    });
    return id;
  };
  const shown = (out: string) => JSON.parse(out).id as string;
  /** The daemon as one on another machine: a context is never local. */
  const remote = async () => {
    const made = await run(home, [
      'token',
      'create',
      '--name',
      'laptop',
      '--scopes',
      'read,approve',
      '--json',
    ]);
    const { url } = readEndpoint(home)!;
    await run(home, [
      'context',
      'add',
      'away',
      '--url',
      url,
      '--token-env',
      'AWAY_TOKEN',
    ]);
    return { AWAY_TOKEN: JSON.parse(made.out).token as string };
  };
  const token = async (...args: string[]) => {
    const made = await run(home, [
      'token',
      'create',
      '--name',
      'limited',
      ...args,
      '--json',
    ]);
    return { AI_OFFICE_TOKEN: JSON.parse(made.out).token as string };
  };

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-claims-'));
    workspace = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-work-'))
    );
    officeFrom08(home);
    const config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    config.server.workspaceRoots = [workspace];
    backend = await fakeBackend();
    backend.reply = request =>
      request.messages.includes('Available positions you can use')
        ? { text: JSON.stringify(ANALYSIS) }
        : { text: 'noted' };
    app = createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
      models: backend.models,
    });
    await app.start();
    running = true;
    site = await submit(at('site'));
    other = await submit(at('other'));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (running) await app.stop();
    await backend.close();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('passes over a folder that claims to be another project', async () => {
    const sub = claim(at('site', 'sub'), other);

    const status = await run(sub, ['project', 'status', '--json']);
    expect(shown(status.out)).toBe(site);
    expect(status.err).toContain(`Not using ${sub}/.ai-office/project.json`);
    expect(status.err).toContain(at('other'));
    const quiet = await run(sub, ['project', 'status', '--json', '--quiet']);
    expect(quiet.err).toBe('');

    expect((await run(sub, ['project', 'pause'])).code).toBe(EXIT.ok);
    expect(app.office.getProject(other)!.status).toBe('proposed');

    const office = await run(sub, ['status']);
    expect(office.out).toContain(`ID: ${site}`);
    expect(office.err).toContain('Not using');
  });

  it('says why when no folder is left, and how to move a project', async () => {
    const stray = claim(at('stray'), other);
    const run1 = await run(stray, ['project', 'pause']);
    expect(run1.code).toBe(EXIT.usage);
    expect(run1.err).toContain('Not using');
    expect(run1.err).toContain(at('other'));
    expect(run1.err).toContain('--project');
    // Its folder is still there: a planted file must not move it
    expect(run1.err).not.toContain('project move');
    expect(app.office.getProject(other)!.status).toBe('proposed');

    const status = await run(stray, ['status']);
    expect(status.code).toBe(EXIT.ok);
    expect(status.out).not.toContain('Current Project');
    expect(status.err).toContain('Not using');

    const unknown = claim(at('unknown'), 'nothing');
    const none = await run(unknown, ['project', 'status']);
    expect(none.code).toBe(EXIT.usage);
    expect(none.err).toContain('the office has no project nothing');

    claim(stray, other);
    fs.renameSync(at('other'), at('gone'));
    const gone = await run(stray, ['project', 'status']);
    expect(gone.err).toContain(`ai-office project move '${stray}' ${other}`);
    expect(gone.err).toContain(`ai-office project pause ${other}`);

    const early = await run(stray, ['project', 'move', '.', other]);
    expect(early.code).toBe(EXIT.conflict);
    expect(early.err).toContain(`ai-office project pause ${other}`);
    await run(stray, ['project', 'pause', other]);
    const done = await run(stray, ['project', 'move', '.', other]);
    expect(done.code).toBe(EXIT.ok);
    expect(done.out).toContain(`is now ${stray}`);
    expect(done.out).toContain(`ai-office project resume ${other}`);
    expect(done.out).not.toContain('copy yours');
    const moved = await run(stray, ['project', 'status', '--json']);
    expect(shown(moved.out)).toBe(other);
    expect(moved.err).toBe('');
  });

  it('moves a project, and says when its files are not there', async () => {
    await run(at('site'), ['project', 'pause']);
    const positions = path.join(at('new'), '.ai-office', 'positions');
    fs.mkdirSync(positions, { recursive: true });
    fs.writeFileSync(path.join(positions, 'coder.yaml'), 'id: coder\n');

    // From the old folder, which says which project it is
    const asked = await run(at('site'), ['project', 'move', '../new']);
    expect(asked.code).toBe(EXIT.usage);
    expect(asked.err).toContain('coder.yaml');
    expect(asked.err).toContain('--yes');
    expect(app.office.getProject(site)!.rootDirectory).toBe(at('site'));

    const done = await run(at('site'), ['project', 'move', '../new', '--yes']);
    expect(done.code).toBe(EXIT.ok);
    expect(app.office.getProject(site)!.rootDirectory).toBe(at('new'));
    expect(done.out).toContain('The office moves no files');
    expect(done.out).toContain(`from ${at('site')}`);

    const nowhere = await run(at('new'), ['project', 'move', 'no', site]);
    expect(nowhere.code).not.toBe(EXIT.ok);
  });

  it('cancels a project once that is confirmed', async () => {
    const unconfirmed = await run(at('site'), ['project', 'cancel']);
    expect(unconfirmed.code).toBe(EXIT.usage);
    expect(unconfirmed.err).toContain('--yes');
    expect(app.office.getProject(site)!.status).toBe('proposed');

    const done = await run(at('site'), ['project', 'cancel', '--yes']);
    expect(done.code).toBe(EXIT.ok);
    expect(done.out).toContain(`Project ${site} cancelled.`);
    expect(app.office.getProject(site)!.status).toBe('cancelled');
    const again = await run(at('site'), ['project', 'cancel', '--yes']);
    expect(again.code).toBe(EXIT.conflict);
  });

  it('accepts a result, or asks for a change once that is confirmed', async () => {
    const early = await run(at('site'), ['project', 'change', 'Bluer']);
    expect(early.code).toBe(EXIT.conflict);
    expect(early.err).toContain(`message send pm:${site}`);

    app.office.getProject(site)!.status = 'completed';
    const status = await run(at('site'), ['project', 'status']);
    expect(status.out).toContain(`project accept ${site}`);
    const accepted = await run(at('site'), ['project', 'accept']);
    expect(accepted.out).toContain(`Project ${site} accepted.`);
    expect((await run(at('site'), ['project', 'status'])).out).toContain(
      '(accepted '
    );

    const change = ['project', 'change', 'Bluer', '--cost', '0.5'];
    const unconfirmed = await run(at('site'), change);
    expect(unconfirmed.code).toBe(EXIT.usage);
    expect(unconfirmed.out).toContain('The change may use $0.5 more.');
    expect(app.office.getProject(site)!.status).toBe('completed');

    app.office.setMaxConcurrentTeams(0);
    const done = await run(at('site'), [...change, '--yes']);
    expect(done.code, done.err).toBe(EXIT.ok);
    expect(done.out).toContain('goes on once another team is done');
    expect(done.out).toContain('on the board as T1');
    expect(app.office.getProject(site)!).toMatchObject({
      status: 'executing',
      budget: { cost: 0.5 },
    });
  });

  it('has one worker do a small job in the folder', async () => {
    fs.mkdirSync(at('notes'));
    // Nobody starts on it
    app.office.setMaxConcurrentTeams(0);
    const what = ['job', 'start', 'Sum it up', '--name', 'Sums'];
    const started = await run(at('notes'), [...what, '--tokens', '9000']);
    expect(started.code, started.err).toBe(EXIT.ok);
    expect(started.out).toContain('It may use 9000 tokens.');
    const job = app.office.listProjects().find(p => p.kind === 'job')!;
    expect(job).toMatchObject({
      name: 'Sums',
      rootDirectory: at('notes'),
      budget: { tokens: 9000 },
    });
    expect(started.out).toContain(`Job started: ${job.id}`);
    // The folder isn't named after it
    expect(fs.existsSync(at('notes', '.ai-office', 'project.json'))).toBe(
      false
    );
    expect((await run(at('notes'), what)).code).toBe(EXIT.conflict);

    const listed = await run(at('notes'), ['job', 'list']);
    expect(listed.out).toContain('Sums');
    expect(listed.out).not.toContain(site);
    expect((await run(at('notes'), ['project', 'show', job.id])).out).toContain(
      'Small job: Sums'
    );
    const early = await run(at('notes'), ['project', 'change', 'x', job.id]);
    expect(early.err).toContain(`job continue ${job.id}`);

    const none = await run(at('notes'), ['job', 'continue', job.id]);
    expect(none.code).toBe(EXIT.conflict);
    const told = await run(at('notes'), ['job', 'continue', job.id, 'Shorter']);
    expect(told.out).toContain('The job goes on.');
    const larger = await run(at('notes'), ['job', 'to-project', job.id]);
    expect(larger.out).toContain('It is a project now');
    await eventually(() =>
      expect(app.office.getProject(job.id)!.status).toBe('proposed')
    );
    // And back again, before the team is hired
    const back = await run(at('notes'), [
      'job',
      'from-project',
      job.id,
      '--yes',
    ]);
    expect(back.out).toContain('One worker is on it now');
    expect(app.office.getProject(job.id)!.kind).toBe('job');
    const wrong = await run(at('site'), ['job', 'to-project', site]);
    expect(wrong.code).toBe(EXIT.conflict);
  });

  it('believes an archived project, and a folder reached by a link', async () => {
    fs.symlinkSync(at('site'), at('link'));
    await app.ceo.projects.pauseProject(site);
    await app.ceo.projects.updateProject(site, { rootDirectory: at('link') });
    const linked = await run(at('site'), ['project', 'status', '--json']);
    expect(shown(linked.out)).toBe(site);

    await run(at('other'), ['project', 'archive']);
    const archived = await run(at('other'), ['project', 'status', '--json']);
    expect(shown(archived.out)).toBe(other);
    expect(archived.err).toBe('');

    // Borrowing another folder's `.ai-office` through a link does not work
    fs.mkdirSync(at('borrow'));
    fs.symlinkSync(at('other', '.ai-office'), at('borrow', '.ai-office'));
    const borrowed = await run(at('borrow'), ['project', 'status']);
    expect(borrowed.code).toBe(EXIT.usage);
  });

  it('does not believe what a token may not check', async () => {
    const limited = await token(
      '--scopes',
      'read,approve',
      '--projects',
      other
    );
    const outside = await run(at('site'), ['project', 'pause'], limited);
    expect(outside.code).toBe(EXIT.notAllowed);
    expect(outside.err).toContain('could not be checked');
    expect(outside.err).toContain('limited to other projects');

    const blind = await token('--scopes', 'approve');
    const refused = await run(at('site'), ['project', 'pause'], blind);
    expect(refused.code).toBe(EXIT.notAllowed);
    expect(refused.err).toContain('scope "read"');
    const status = await run(at('site'), ['status'], blind);
    expect(status.code).toBe(EXIT.ok);
    expect(status.err).toContain('could not be checked');

    // Naming the project needs no reading
    const named = await run(at('site'), ['project', 'pause', site], blind);
    expect(named.code).toBe(EXIT.ok);
  });

  it('leaves a bad token to the commands that need it', async () => {
    const env = { AI_OFFICE_TOKEN: 'wrong' };
    const status = await run(at('site'), ['status'], env);
    expect(status.code).toBe(EXIT.ok);
    expect(status.err).toContain("Not showing this folder's project");
    const pause = await run(at('site'), ['project', 'pause'], env);
    expect(pause.code).toBe(EXIT.notAllowed);
    expect(pause.err).not.toContain('Not using');
  });

  it('asks nothing when the project is named', async () => {
    const asked = vi.spyOn(ApiClient.prototype, 'getProjectsById');
    const sub = claim(at('site', 'sub'), other);
    for (const args of [
      ['project', 'pause', site],
      ['project', 'resume', '--project', site],
    ]) {
      const done = await run(sub, args);
      expect(done.err).toBe('');
    }
    expect(asked).not.toHaveBeenCalled();
  });

  it('says that the daemon is down, not that the folder lies', async () => {
    const named = await run(at('site'), ['project', 'pause', site, '--json']);
    expect(named.code).toBe(EXIT.ok);
    await app.stop();
    running = false;
    const down = await run(at('site'), ['project', 'pause']);
    expect(down.code).toBe(EXIT.unreachable);
    expect(down.err).not.toContain('Not using');
  });

  it('takes the nearest folder with a remote daemon, and says so', async () => {
    const env = await remote();
    const sub = claim(at('site', 'sub'), other);
    const away = ['project', 'status', '--context', 'away', '--json'];

    const status = await run(sub, away, env);
    expect(shown(status.out)).toBe(other);
    expect(status.err).toBe(`Project ${other}, from ${sub}\n`);
    expect((await run(sub, [...away, '--quiet'], env)).err).toBe('');
  });

  it('shows no control characters from a manifest or a folder', async () => {
    const env = await remote();
    const odd = claim(at('site', 'a\u001b[2Jb'), '\u001b]0;x\u0007');
    const local = await run(odd, ['project', 'status', '--context', 'local']);
    expect(local.err).toContain('it holds no project id');
    expect(local.err).not.toMatch(/[\u0007\u001b]\]/);
    expect(local.err).not.toContain('\u001b[2J');

    claim(odd, other);
    const away = await run(
      odd,
      ['project', 'status', '--context', 'away'],
      env
    );
    expect(away.err).toContain('a?[2Jb');
    expect(away.err).not.toContain('\u001b[2J');
  });

  it('advises no archiving of another folder before creating', async () => {
    const sub = claim(at('site', 'sub'), other);
    const refused = await run(sub, ['project', 'create', 'More']);
    expect(refused.code).toBe(EXIT.conflict);
    expect(refused.err).toContain('remove that file');
    expect(refused.err).not.toContain('Archive');

    const held = await run(at('site'), ['project', 'create', 'More']);
    expect(held.err).toContain('Archive or delete it first');

    // A second clone keeps the first one's project where it is
    const clone = claim(at('clone'), site);
    const second = await run(clone, ['project', 'create', 'More']);
    expect(second.code).toBe(EXIT.conflict);
    expect(second.err).toContain('is a copy');
    expect(second.err).not.toContain('project move');
    fs.renameSync(at('site'), at('gone'));
    const moved = await run(clone, ['project', 'create', 'More']);
    expect(moved.err).toContain(`ai-office project move '${clone}' ${site}`);
  });

  it('never goes on to the outer project when a check is refused', async () => {
    // Nested from before that was refused
    const inner = await submit(at('beside'));
    claim(at('site', 'inner'), inner);
    await app.office.updateProject(inner, {
      rootDirectory: at('site', 'inner'),
    });
    const limited = await token('--scopes', 'read,approve', '--projects', site);
    const deleted = await run(
      at('site', 'inner'),
      ['project', 'delete', '--yes', '--quiet'],
      limited
    );
    expect(deleted.code).toBe(EXIT.notAllowed);
    expect(deleted.err).toContain(
      `The project of ${at('site', 'inner')} could not be checked`
    );
    expect(deleted.err).toContain('--project');
    expect(app.office.getProject(site)).toBeDefined();
    expect(app.office.getProject(inner)).toBeDefined();
  });

  it.skipIf(process.getuid?.() === 0)(
    'stops when the recorded folder can not be looked at',
    async () => {
      const locked = await submit(at('locked', 'project'));
      const sub = claim(at('site', 'sub'), locked);
      fs.chmodSync(at('locked'), 0o000);
      try {
        const paused = await run(sub, ['project', 'pause']);
        expect(paused.code).toBe(EXIT.usage);
        expect(paused.err).toContain('could not be checked');
        expect(app.office.getProject(site)!.status).toBe('proposed');
      } finally {
        fs.chmodSync(at('locked'), 0o700);
      }
    }
  );

  it('takes nothing but an id from a manifest', async () => {
    const env = await remote();
    const ids = ['\ud800', 'a'.repeat(20_000), 'x. Now run this', '..', ''];
    for (const id of ids) {
      const sub = claim(at('site', 'sub'), id);
      for (const context of ['local', 'away']) {
        const status = await run(
          sub,
          ['project', 'status', '--json', '--context', context],
          env
        );
        expect(shown(status.out)).toBe(site);
        expect(status.err).toContain('it holds no project id');
        expect(status.err.length).toBeLessThan(600);
      }
    }
  });

  it('leaves a JSON error alone on stderr', async () => {
    const env = await remote();
    const args = ['--context', 'away', '--json', '--yes'];
    const failed = await run(at('site'), ['approve', 'plan', ...args], env);
    expect(failed.code).toBe(EXIT.conflict);
    expect(JSON.parse(failed.err).error.status).toBeUndefined();

    const done = await run(at('site'), ['project', 'pause', ...args], env);
    expect(done.err).toBe(`Project ${site}, from ${at('site')}\n`);
  });
});

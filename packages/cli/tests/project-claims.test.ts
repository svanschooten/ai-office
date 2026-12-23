/** Which project the folder a command runs in belongs to. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createOffice, OfficeApp } from '@ai-office/daemon/composition';
import { loadOfficeConfig } from '@ai-office/core/config';
import { OfficeDatabase } from '@ai-office/daemon/store/office-database';
import { ExecutionService } from '@ai-office/daemon/runtime/execution/service';
import { readEndpoint } from '@ai-office/core/endpoint';
import { ApiClient } from '../src/api/client';
import { EXIT } from '../src/errors';
import { stubEmbedder } from '../../../tests/helpers/office';
import { eventually } from '../../../tests/helpers/eventually';
import { FakeBackend, fakeBackend } from '../../../tests/helpers/fake-backend';
import { runCli } from '../../../tests/helpers/cli';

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
    await eventually(() =>
      expect(app.office.getProject(id)!.status).toBe('proposed')
    );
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
    expect(run1.err).toContain(`PATCH /api/v1/projects/${other}`);
    expect(run1.err).toContain('--project');
    expect(app.office.getProject(other)!.status).toBe('proposed');

    const status = await run(stray, ['status']);
    expect(status.code).toBe(EXIT.ok);
    expect(status.out).not.toContain('Current Project');
    expect(status.err).toContain('Not using');

    const unknown = claim(at('unknown'), 'nothing');
    const none = await run(unknown, ['project', 'status']);
    expect(none.code).toBe(EXIT.usage);
    expect(none.err).toContain('the office has no project nothing');
    // A route that is not a project's
    for (const id of ['.', '..']) {
      claim(unknown, id);
      const dots = await run(unknown, ['project', 'status']);
      expect(dots.err).toContain('the office has no project');
    }

    await app.ceo.updateProject(other, { rootDirectory: stray });
    const moved = await run(stray, ['project', 'status', '--json']);
    expect(shown(moved.out)).toBe(other);
    expect(moved.err).toBe('');
  });

  it('believes an archived project, and a folder reached by a link', async () => {
    fs.symlinkSync(at('site'), at('link'));
    await app.ceo.updateProject(site, { rootDirectory: at('link') });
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
    expect(outside.err).toContain('it could not be checked');
    expect(outside.err).toContain('limited to other projects');

    const blind = await token('--scopes', 'approve');
    const refused = await run(at('site'), ['project', 'pause'], blind);
    expect(refused.code).toBe(EXIT.notAllowed);
    expect(refused.err).toContain('scope "read"');
    const status = await run(at('site'), ['status'], blind);
    expect(status.code).toBe(EXIT.ok);
    expect(status.err).toContain('it could not be checked');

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
  });
});

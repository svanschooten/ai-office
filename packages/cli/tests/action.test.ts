/** The CLI as a whole: global flags, output, errors and exit codes. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { ApiRequestError, UnreachableError } from '../src/api/client';
import { EXIT, exitCodeOf } from '../src/errors';
import { completionScript } from '../src/commands/completion';
import {
  createOffice,
  OfficeApp,
} from '@svanschooten/ai-office-daemon/composition';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { ContextStore } from '@svanschooten/ai-office-core/contexts';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import { ExecutionService } from '@svanschooten/ai-office-daemon/runtime/execution/service';
import { stubEmbedder } from '../../../tests/helpers/office';
import { runCli } from '../../../tests/helpers/cli';
import { officeFrom08 } from '../../../tests/helpers/office-08';

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-cli-'));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe('exit codes', () => {
  it('tells the kinds of failure apart', () => {
    const answered = (status: number) =>
      exitCodeOf(new ApiRequestError('no', status));
    expect(exitCodeOf(new UnreachableError('no'))).toBe(EXIT.unreachable);
    expect(answered(404)).toBe(EXIT.notFound);
    expect([answered(401), answered(403)]).toEqual([4, 4]);
    expect([answered(409), answered(412), answered(422)]).toEqual([5, 5, 5]);
    expect([answered(400), answered(500)]).toEqual([1, 1]);
    expect(exitCodeOf(new Error('anything'))).toBe(EXIT.usage);
  });
});

describe('the CLI against a daemon', () => {
  let app: OfficeApp;
  let url: string;
  /** Where projects may be: outside the office home. */
  let sites: string;

  beforeEach(async () => {
    sites = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-sites-'));
    officeFrom08(home);
    const config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    config.server.workspaceRoots = [sites];
    app = createOffice(config, {
      database: new OfficeDatabase(config.paths.officeDb),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
    });
    await app.start();
    url = JSON.parse(
      fs.readFileSync(path.join(home, 'endpoint.json'), 'utf8')
    ).url;
  });

  afterEach(async () => {
    await app.stop();
    fs.rmSync(sites, { recursive: true, force: true });
  });

  const cli = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    runCli(args, { home, env });

  it('finds the local daemon and prints JSON', async () => {
    const { code, out, err } = await cli(['project', 'list', '--json']);
    expect({ code, err }).toEqual({ code: EXIT.ok, err: '' });
    expect(JSON.parse(out)).toEqual([]);
  });

  it('takes the global flags before the command, too', async () => {
    const { out } = await cli(['--json', 'inbox']);
    expect(JSON.parse(out)).toEqual([]);
  });

  it('exits 3 for what does not exist, with a JSON error', async () => {
    const { code, out, err } = await cli(['project', 'show', 'nope', '--json']);
    expect(code).toBe(EXIT.notFound);
    expect(out).toBe('');
    expect(JSON.parse(err)).toMatchObject({
      error: { code: 'not_found', status: 404 },
    });
  });

  it('exits 4 for a token that is not allowed', async () => {
    const { code } = await cli(['project', 'list'], {
      AI_OFFICE_URL: url,
      AI_OFFICE_TOKEN: 'wrong',
    });
    expect(code).toBe(EXIT.notAllowed);
  });

  it('exits 2 when nobody answers', async () => {
    const { code, err } = await cli(['status'], {
      AI_OFFICE_URL: 'http://127.0.0.1:1',
    });
    expect(code).toBe(EXIT.unreachable);
    expect(err).toContain("Can't reach the daemon");
  });

  it('exits 1 without a project to act on', async () => {
    const { code, err } = await cli(['project', 'pause']);
    expect(code).toBe(EXIT.usage);
    expect(err).toContain('--project');
  });

  it('uses the context asked for, with the token it refers to', async () => {
    const token = fs.readFileSync(path.join(home, 'credentials'), 'utf8');
    const store = new ContextStore(home);
    store.add('here', { url, token_env: 'OFFICE_TOKEN' });
    store.add('gone', { url: 'http://127.0.0.1:1' }, true);

    expect((await cli(['inbox'])).code).toBe(EXIT.unreachable);
    expect(
      (
        await cli(['inbox', '--context', 'here'], {
          OFFICE_TOKEN: token.trim(),
        })
      ).code
    ).toBe(EXIT.ok);
    const unset = await cli(['inbox', '--context', 'here']);
    expect(unset.err).toContain('OFFICE_TOKEN');
    expect((await cli(['inbox', '--context', 'local'])).code).toBe(EXIT.ok);
    expect((await cli(['inbox', '--context', 'other'])).code).toBe(
      EXIT.notFound
    );
  });

  it('refuses a second project in a folder that has one', async () => {
    const root = path.join(sites, 'site');
    fs.mkdirSync(root);
    const args = ['project', 'create', 'A site', '--dir', root];
    expect(await cli(args)).toMatchObject({ code: EXIT.ok, err: '' });
    const again = await cli(args);
    expect(again.code).toBe(EXIT.conflict);
    expect(again.err).toContain('already holds project');
  });

  it('asks before it takes a folder that holds office files', async () => {
    const root = path.join(sites, 'planted');
    const planted = '.ai-office/positions/coder.yaml';
    fs.mkdirSync(path.join(root, '.ai-office/positions'), { recursive: true });
    fs.writeFileSync(path.join(root, planted), 'id: coder');
    const args = ['project', 'create', 'A site', '--dir', root];
    const create = (answer: boolean, asked: string[] = []) =>
      runCli(args, {
        home,
        ask: async question => {
          asked.push(question);
          return answer;
        },
      });

    const unasked = await cli([...args, '--json']);
    expect(unasked.code).toBe(EXIT.usage);
    expect(unasked.err).toContain('--yes');
    expect(unasked.err).toContain(planted);

    const asked: string[] = [];
    expect((await create(false, asked)).out).toContain('No project was');
    expect(asked[0]).toContain(`${planted} (position template)`);
    expect(await app.ceo.projects.listProjects()).toHaveLength(0);

    expect((await create(true)).code).toBe(EXIT.ok);
    expect(await app.ceo.projects.listProjects()).toHaveLength(1);
  });

  it('verifies and exports the audit log through the API', async () => {
    await app.office.getDatabase().events.append({
      type: 'project.resumed',
      actor: 'system',
      data: {},
    } as never);
    const verified = await cli(['events', 'verify', '--json']);
    expect(JSON.parse(verified.out)).toMatchObject({ ok: true });

    const exported = await cli(['events', 'export']);
    expect(exported.err).toBe('');
    const [first] = exported.out.trim().split('\n');
    expect(JSON.parse(first!)).toMatchObject({
      seq: 1,
      hash: expect.any(String),
      prevHash: expect.any(String),
    });
  });
});

describe('shell completion', () => {
  const script = async (shell: string) =>
    (await runCli(['completion', shell], { home })).out;

  it('completes commands and options in bash', async () => {
    const file = path.join(home, 'completion.bash');
    fs.writeFileSync(file, await script('bash'));
    const complete = (...typed: string[]) =>
      execFileSync('bash', [
        '-c',
        `source "$0"; COMP_WORDS=("$@"); COMP_CWORD=$((\${#COMP_WORDS[@]} - 1))
         _ai_office; printf '%s\\n' "\${COMPREPLY[@]}"`,
        file,
        ...typed,
      ])
        .toString()
        .trim()
        .split('\n');

    expect(complete('ai-office', 'proj')).toEqual(['project']);
    expect(complete('ai-office', 'project', 'sho')).toEqual(['show']);
    expect(complete('ai-office', 'project', 'show', '--js')).toEqual([
      '--json',
    ]);
  });

  it('writes a script for zsh and fish', async () => {
    expect(await script('zsh')).toContain('compdef _ai_office ai-office');
    expect(await script('fish')).toContain('complete -c ai-office');
  });

  it('knows no other shell', () => {
    expect(() => completionScript({} as never, 'tcsh')).toThrow('tcsh');
  });
});

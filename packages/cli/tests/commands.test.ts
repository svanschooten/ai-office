/** The commands of ticket 061, against a daemon with a fake model backend. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import type { Command } from 'commander';
import { readCredentials } from '@svanschooten/ai-office-core/credentials';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import {
  createOffice,
  OfficeApp,
} from '@svanschooten/ai-office-daemon/composition';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import { ExecutionService } from '@svanschooten/ai-office-daemon/runtime/execution/service';
import { EXIT } from '../src/errors';
import { EXAMPLES } from '../src/examples';
import { ApiClient } from '../src/api/client';
import { buildCli } from '../src/program';
import { stubEmbedder } from '../../../tests/helpers/office';
import { eventually } from '../../../tests/helpers/eventually';
import { FakeBackend, fakeBackend } from '../../../tests/helpers/fake-backend';
import { CliRun, runCli } from '../../../tests/helpers/cli';
import { officeFrom08 } from '../../../tests/helpers/office-08';

describe('the command set', () => {
  const { program } = buildCli();
  const tree = (command: Command): Record<string, string[]> =>
    Object.fromEntries(
      command
        .createHelp()
        .visibleCommands(command)
        .map(c => [
          c.name(),
          c
            .createHelp()
            .visibleCommands(c)
            .map(sub => sub.name()),
        ])
    );

  it('is the one of the ticket', () => {
    expect(tree(program)).toEqual({
      office: [
        'start',
        'stop',
        'status',
        'restart',
        'keep',
        'watch',
        'logs',
        'service',
        'shortcut',
        'quad9',
        'doctor',
      ],
      project: [
        'create',
        'status',
        'list',
        'results',
        'show',
        'pause',
        'resume',
        're-evaluate',
        'cancel',
        'accept',
        'archive',
        'delete',
        'change',
        'move',
        'hidden',
        'unhide',
        'workers',
        'team',
        'plan',
        'questions',
        'answer',
        'dismiss',
        'checkpoints',
        'lessons',
        'memory',
        'text',
        'budget',
      ],
      job: ['start', 'list', 'continue', 'to-project', 'from-project'],
      routine: [
        'add',
        'list',
        'show',
        'edit',
        'pause',
        'resume',
        'run',
        'remove',
      ],
      approve: ['team', 'plan', 'staff'],
      reject: ['team', 'plan', 'staff'],
      ceo: ['show', 'update'],
      worker: [
        'list',
        'show',
        'chat',
        'export',
        'update',
        'reload',
        'pause',
        'resume',
        'terminate',
      ],
      message: ['send', 'list', 'show', 'reply'],
      inbox: ['list', 'show', 'reply', 'dismiss'],
      notifications: ['show', 'set', 'on', 'off', 'test', 'phone'],
      board: ['show'],
      task: ['list', 'show', 'cancel', 'accept-script'],
      file: ['list', 'show', 'download', 'open', 'reveal', 'editors'],
      attachment: ['list', 'delete'],
      'save-point': ['list', 'diff', 'restore'],
      git: ['commit', 'list', 'push', 'sign-off'],
      checkpoint: [
        'list',
        'show',
        'add',
        'edit',
        'drop',
        'approve',
        'change',
        'stop',
      ],
      open: [],
      playbook: ['list', 'show', 'validate'],
      memory: [
        'list',
        'add',
        'edit',
        'remove',
        'suggest',
        'proposals',
        'approve',
        'reject',
      ],
      backup: ['folder', 'keep', 'make', 'list', 'check', 'restore'],
      lesson: [
        'list',
        'proposals',
        'approve',
        'reject',
        'add',
        'edit',
        'merge',
        'remove',
      ],
      position: [
        'list',
        'follow-ceo',
        'show',
        'new',
        'allow-network',
        'validate',
      ],
      'web-search': ['show', 'connect', 'disconnect'],
      connection: [
        'add',
        'list',
        'show',
        'allow',
        'calls',
        'call',
        'approve',
        'refuse',
        'answer',
        'off',
        'key',
        'check',
        'remove',
        'project',
        'give',
        'take',
        'web',
        'log',
        'sign-in',
        'forget-google',
      ],
      backend: [
        'connect',
        'credit',
        'list',
        'test',
        'resume',
        'remove',
        'limits',
        'vision',
        'private',
        'usage',
        'add',
        'update',
      ],
      model: ['list'],
      benchmark: [
        'list',
        'show',
        'shared',
        'run',
        'status',
        'stop',
        'share',
        'compare',
        'verdict',
        'verdicts',
      ],
      token: ['create', 'list', 'revoke'],
      folder: ['list', 'create'],
      session: ['list', 'end'],
      context: ['add', 'list', 'use', 'remove'],
      events: ['list', 'verify', 'export'],
      start: [],
      stop: [],
      status: [],
      completion: [],
      tls: ['fingerprint'],
    });
  });

  it('shows examples for every command, and only real ones', () => {
    const paths: string[] = [];
    const walk = (command: Command, at: string[]) => {
      paths.push(at.join(' '));
      command
        .createHelp()
        .visibleCommands(command)
        .forEach(c => walk(c, [...at, c.name()]));
    };
    walk(program, []);
    expect(Object.keys(EXAMPLES).sort()).toEqual(paths.sort());
  });

  it('prints them with the help', () => {
    let shown = '';
    const { program } = buildCli({
      env: {},
      cwd: '.',
      io: { out: text => (shown += text), err: () => {} },
    });
    program.commands.find(c => c.name() === 'board')!.commands[0]!.outputHelp();
    expect(shown).toContain('$ ai-office board show <project>');
  });
});

const ANALYSIS = {
  formal_name: 'Site',
  details: 'A small site',
  subprojects: [],
  team_composition: [{ position_id: 'coder', count: 1, reason: 'code' }],
  complexity_estimate: 'low',
};

describe('working with a project', () => {
  let home: string;
  let root: string;
  let backend: FakeBackend;
  let app: OfficeApp;
  let projectId: string;
  /** What was started on the desktop, which is not a real one. */
  let opened: string[][];
  /** What the user answers; each question is recorded. */
  let answer: boolean;
  let asked: string[];

  const cli = (...args: string[]): Promise<CliRun> =>
    runCli(args, {
      home,
      cwd: root,
      ask: async question => {
        asked.push(question);
        return answer;
      },
    });
  const json = async (...args: string[]) => {
    const run = await cli(...args, '--json', '--yes');
    expect({ code: run.code, err: run.err }).toEqual({ code: 0, err: '' });
    return JSON.parse(run.out);
  };
  const project = () => app.office.getProject(projectId)!;
  const workers = () => Array.from(app.office.getActiveWorkers().values());
  const writePlan = (plan: string) =>
    new ProjectDocument(root).update(doc => doc.set('Plan', plan));
  const submitPlan = async () => {
    await writePlan('1. Build the page');
    await app.office.lifecycle.project(project(), 'plan_submitted', 'ceo');
  };

  beforeEach(async () => {
    answer = true;
    asked = [];
    opened = [];
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-commands-'));
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-site-'));
    officeFrom08(home);
    const config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    config.server.workspaceRoots = [root];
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
      desktop: {
        platform: 'darwin',
        release: '',
        env: {},
        home,
        exists: file => /Zed|TextEdit/.test(file),
        run: () => Promise.reject(new Error('not on macOS')),
        start: async ({ args }) => opened.push(args) > 0,
      },
    });
    await app.start();
    projectId = (await json('project', 'create', 'A site')).projectId;
    await eventually(() => expect(project().status).toBe('proposed'));
  });

  afterEach(async () => {
    await app.stop();
    await backend.close();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('shows a hidden file again only after a yes that names it', async () => {
    const list = path.join(root, '.ai-office', 'hidden.json');
    const entry = (link: string, target: string) => ({
      link,
      pattern: '.env',
      target,
    });
    fs.mkdirSync(path.dirname(list), { recursive: true });
    fs.writeFileSync(
      list,
      JSON.stringify([entry('.env', 'prod.txt'), entry('a/.env', 'a/b.txt')])
    );
    expect((await cli('project', 'hidden')).out).toContain(
      'prod.txt (link: .env)'
    );

    answer = false;
    const declined = await cli('project', 'unhide', 'prod.txt');
    expect(asked).toEqual(['Let the workers read prod.txt again?']);
    expect(declined.out).toContain('Nothing was changed.');
    expect(JSON.parse(fs.readFileSync(list, 'utf8'))).toHaveLength(2);

    // By the link too
    expect(await json('project', 'unhide', 'a/.env')).toEqual([
      entry('.env', 'prod.txt'),
    ]);
    expect((await cli('project', 'unhide', 'gone', '--yes')).err).toContain(
      'is not on the list'
    );
    expect((await cli('project', 'hidden', 'no-such')).code).toBe(
      EXIT.notFound
    );
    // A token that may approve, and not change settings
    const { token } = await json(
      ...[
        'token',
        'create',
        '--name',
        'helper',
        '--scopes',
        'read,interact,approve',
      ]
    );
    const refused = await runCli(
      ['project', 'unhide', 'prod.txt', projectId, '--yes'],
      {
        home,
        cwd: root,
        env: {
          AI_OFFICE_URL: readEndpoint(home)!.url,
          AI_OFFICE_TOKEN: token,
        },
      }
    );
    expect(refused.err).toContain('scope "admin"');
    expect(JSON.parse(fs.readFileSync(list, 'utf8'))).toHaveLength(1);
  });

  it('takes no empty folder for the current one', async () => {
    await cli('project', 'pause', projectId);
    const moved = await cli('project', 'move', '', projectId, '--yes');
    expect(moved.err).toContain('The folder is empty');
    expect(project().rootDirectory).toBe(root);
    // The current folder when it is said
    expect((await cli('project', 'move', '.', projectId)).code).toBe(EXIT.ok);

    const client = new ApiClient({ home, env: {} } as never);
    for (const rootDirectory of ['', '  ']) {
      await expect(
        client.patchProjectsById(projectId, { rootDirectory })
      ).rejects.toThrow('The folder is empty');
    }
  });

  it('asks before approving, and needs --yes without a terminal', async () => {
    answer = false;
    const declined = await cli('approve', 'team');
    expect(declined.out).toContain('coder-1');
    expect(declined.out).toContain('Nothing was changed.');
    expect(asked).toEqual(['Approve this team?']);

    const unattended = await runCli(['approve', 'team', projectId], { home });
    expect(unattended.code).toBe(EXIT.usage);
    expect(unattended.err).toContain('--yes');
    // JSON output has nowhere to ask
    expect((await cli('approve', 'team', '--json')).code).toBe(EXIT.usage);
    expect(project().status).toBe('proposed');

    answer = true;
    expect((await cli('approve', 'team')).code).toBe(EXIT.ok);
    expect(workers()).toHaveLength(2);
  });

  it('approves only the proposal it showed', async () => {
    const run = await runCli(['approve', 'team'], {
      home,
      cwd: root,
      // The CEO changes the proposal while the user reads it
      ask: async () => {
        await app.ceo.proposals.changeTeamProposal(
          projectId,
          [{ op: 'set_pm_count', count: 2 }],
          { dryRun: false }
        );
        return true;
      },
    });
    expect(run.code).toBe(EXIT.conflict);
    expect(run.err).toContain('changed since you read it');
    expect(project().status).toBe('proposed');
    expect(workers()).toEqual([]);
  });

  it('names the subject: approve alone does nothing', async () => {
    const bare = await cli('approve', projectId);
    expect(bare.code).not.toBe(EXIT.ok);
    expect(project().status).toBe('proposed');
    // And never falls back to approving the team
    expect((await cli('approve', 'plan', '--yes')).code).toBe(EXIT.conflict);
    expect(project().status).toBe('proposed');
  });

  it('sends a plan back, then approves the revised one', async () => {
    await json('approve', 'team');
    await submitPlan();

    const rejected = await cli(
      'reject',
      'plan',
      '--reason',
      'Add tests',
      '--yes'
    );
    expect(rejected.out).toContain('1. Build the page');
    expect(rejected.code).toBe(EXIT.ok);
    expect(project().status).toBe('planning');
    await eventually(() =>
      expect(backend.requests.some(r => r.messages.includes('Add tests'))).toBe(
        true
      )
    );

    await submitPlan();
    // A project changed since its plan was shown is not approved
    const changed = await runCli(
      ['approve', 'plan', '--budget-tokens', '500'],
      {
        home,
        cwd: root,
        ask: async () => {
          await app.ceo.projects.setProjectBudget(projectId, { cost: 3 });
          return true;
        },
      }
    );
    expect(changed.code).toBe(EXIT.conflict);
    expect(project().status).toBe('awaiting_plan_approval');
    expect(project().budget?.tokens).toBeUndefined();

    // Nor is another plan than the one shown
    const rewritten = await runCli(['approve', 'plan'], {
      home,
      cwd: root,
      ask: async () => {
        await writePlan('1. Build a shop');
        return true;
      },
    });
    expect(rewritten.code).toBe(EXIT.conflict);
    expect(rewritten.err).toContain('plan has changed');

    // There is nothing to approve in an empty one
    await writePlan('');
    const empty = await cli('approve', 'plan');
    expect(empty.code).toBe(EXIT.conflict);
    expect(empty.err).toContain('ai-office reject plan');
    expect(project().status).toBe('awaiting_plan_approval');
    await writePlan('1. Build the page');

    const approved = await cli('approve', 'plan', '--budget-tokens', '500');
    expect(asked.at(-1)).toBe('Approve this plan?');
    expect(approved.code).toBe(EXIT.ok);
    expect(project().status).toBe('executing');
    // The budget came with the approval
    expect(project().budget).toMatchObject({ tokens: 500, cost: 3 });
  });

  it('shows proposed staff before answering it', async () => {
    await json('approve', 'team');
    const id = 'staff-1';
    await app.office.getDatabase().staffRequests.add({
      id,
      projectId,
      positionId: 'writer',
      count: 1,
      reason: 'Docs are needed',
      requestedBy: 'ceo',
      lead: false,
    });

    answer = false;
    const shown = await cli('reject', 'staff', id);
    expect(shown.out).toContain('1 x writer');
    expect(asked).toEqual(['Reject this request?']);

    await json('reject', 'staff', id);
    expect((await cli('approve', 'staff', id, '--yes')).code).toBe(
      EXIT.conflict
    );
    expect((await cli('approve', 'staff', 'staff-9')).code).toBe(EXIT.notFound);
  });

  it('shows the board and calls a task off', async () => {
    await json('approve', 'team');
    const lead = workers()[0]!.getConfig();
    await app.ceo.board.create(
      { workerId: lead.id, projectId },
      { title: 'Page', description: 'd', definitionOfDone: 'works' }
    );

    expect((await json('task', 'list')).map((t: any) => t.id)).toEqual(['T1']);
    expect((await cli('task', 'show', 't1')).out).toContain('Done when: works');
    const board = await cli('board', 'show');
    expect(board.out).toContain('| T1 |');
    expect(board.out).toContain(`${lead.name} (project-manager)`);

    const db = app.office.getDatabase();
    const [stored] = await db.tasks.list(projectId);
    await db.tasks.save({
      ...stored!,
      checks: ['tests'],
      checkRun: {
        at: '2026-12-16T10:00:00.000Z',
        bounces: 2,
        results: [
          {
            id: 'tests',
            command: 'npm test',
            required: true,
            outcome: 'failed',
            exitCode: 1,
            output: '3 tests failed',
          },
        ],
      },
    });
    const shown = await cli('task', 'show', 'T1');
    expect(shown.out).toContain('tests (`npm test`): failed, exit code 1');
    expect(shown.out).toContain('3 tests failed');
    expect(shown.out).toContain('Sent back by its checks: 2');

    const root = (await json('project', 'status')).rootDirectory;
    fs.mkdirSync(path.join(root, '.ai-office'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai-office/checks.yaml'),
      'checks:\n  - id: tests\n    command: node check.js\n'
    );
    fs.writeFileSync(path.join(root, 'check.js'), 'original');
    expect((await cli('task', 'accept-script', 'tests')).out).toContain(
      'Nothing that tests runs was changed'
    );
    fs.writeFileSync(path.join(root, 'check.js'), 'mended');
    expect(await json('task', 'accept-script', 'tests')).toEqual({
      files: ['check.js'],
    });
    expect((await cli('task', 'accept-script', 'typo')).code).toBe(
      EXIT.notFound
    );

    answer = false;
    await cli('task', 'cancel', 'T1');
    expect((await json('task', 'show', 'T1')).status).toBe('ready');
    expect((await json('task', 'cancel', 'T1')).status).toBe('cancelled');
    expect((await cli('task', 'cancel', 'T1', '--yes')).code).toBe(
      EXIT.conflict
    );
    expect((await cli('task', 'show', 'T9')).code).toBe(EXIT.notFound);
  });

  it('makes no project with checkpoints that make no sense', async () => {
    const other = path.join(root, 'other');
    fs.mkdirSync(other);
    const before = Array.from(app.office.listProjects()).length;
    const create = (...when: string[]) =>
      cli(
        ...['project', 'create', 'A shop', '--dir', other],
        ...when.flatMap(w => ['--checkpoint', w])
      );
    expect((await create('design', 'design')).code).toBe(EXIT.conflict);
    expect((await create('cost=-1')).code).toBe(EXIT.usage);
    expect(Array.from(app.office.listProjects())).toHaveLength(before);
  });

  it('shows what the plan proposes, to drop or keep with the approval', async () => {
    expect(await json('project', 'checkpoints', '1', projectId)).toMatchObject({
      maxCheckpoints: 1,
    });
    expect((await cli('project', 'checkpoints', 'many')).code).toBe(EXIT.usage);
    await json('approve', 'team');
    const lead = workers()
      .map(w => w.getConfig())
      .find(w => w.role === 'project_manager')!;
    const propose = (...when: string[]) =>
      app.ceo.board.checkpoints.propose(
        { projectId, workerId: lead.id },
        when.map(w => ({ when: w, reason: 'It decides the rest' }))
      );
    await expect(propose('design', 'result')).rejects.toThrow('1 at most');
    await propose('design');
    await submitPlan();
    const shown = await cli('approve', 'plan');
    expect(shown.out).toContain('C1  The design is ready');
    expect(shown.out).toContain('It decides the rest');
    expect(await json('checkpoint', 'list')).toMatchObject([
      { id: 'C1', status: 'open' },
    ]);
    expect(
      (await json('project', 'checkpoints', 'default')).maxCheckpoints
    ).toBeUndefined();
  });

  it('starts a project with your default, or without', async () => {
    // Its folder holds those of the new ones
    await json('project', 'delete', projectId);
    // As a user does: what is only in memory goes with the next reload
    await new ApiClient({ home }).patchSettings({
      checkpoints: { default: ['result', 'cost=3'] },
    });
    const start = async (name: string, ...more: string[]) => {
      const dir = path.join(root, name);
      fs.mkdirSync(dir);
      const { projectId: id } = await json(
        ...['project', 'create', name, '--dir', dir],
        ...more
      );
      const found = await json('checkpoint', 'list', '--project', id);
      return found.map((c: { kind: string }) => c.kind);
    };
    expect(await start('one')).toEqual(['result', 'cost']);
    expect(await start('two', '--checkpoint', 'design')).toEqual(['design']);
    expect(await start('three', '--no-checkpoint')).toEqual([]);
  });

  it('holds the work at a checkpoint until you answer', async () => {
    await json('approve', 'team');
    expect((await cli('checkpoint', 'list')).out).toContain('No checkpoints');
    expect(await json('checkpoint', 'add', 'design')).toMatchObject({
      id: 'C1',
      kind: 'design',
      approval: true,
    });
    expect(
      await json('checkpoint', 'add', 'the texts', '--notify')
    ).toMatchObject({ id: 'C2', kind: 'own', approval: false });
    expect(await json('checkpoint', 'add', 'cost=2.5')).toMatchObject({
      kind: 'cost',
      amount: 2.5,
    });
    expect((await cli('checkpoint', 'add', 'cost=much')).code).toBe(EXIT.usage);
    expect((await cli('checkpoint', 'add', 'design')).code).toBe(EXIT.conflict);
    answer = false;
    await cli('checkpoint', 'drop', 'C3');
    expect(await json('checkpoint', 'list')).toHaveLength(3);
    answer = true;
    await cli('checkpoint', 'drop', 'C3');
    expect(await json('checkpoint', 'list')).toMatchObject([
      { id: 'C1' },
      { id: 'C2' },
    ]);

    await submitPlan();
    await json('approve', 'plan');
    const { board } = app.ceo;
    const actor = (role: string) => ({
      projectId,
      workerId: workers()
        .map(w => w.getConfig())
        .find(w => (w.role ?? 'worker') === role)!.id,
    });
    const lead = actor('project_manager');
    const coder = actor('worker');
    for (const title of ['Design', 'Build']) {
      await board.create(lead, {
        title,
        description: title,
        definitionOfDone: 'It works',
        owner: coder.workerId,
      });
    }
    const finish = async (id: string) => {
      await board.assign(lead, id, coder.workerId);
      await board.start(coder, id);
      await board.submit(coder, id, 'Done');
      await board.update(lead, id, { status: 'done' });
    };
    expect((await cli('checkpoint', 'show')).code).toBe(EXIT.conflict);
    expect((await cli('checkpoint', 'show', 'C9')).code).toBe(EXIT.usage);
    expect((await cli('checkpoint', 'edit', 'C1')).code).toBe(EXIT.usage);
    expect(
      await json('checkpoint', 'edit', 'c1', '--after', 'T1')
    ).toMatchObject({ status: 'placed', holds: ['T2'] });
    // One added now holds it all, until the manager says that it comes later
    const later = await json('checkpoint', 'add', 'before the release');
    expect(later).toMatchObject({ holds: ['T1', 'T2'] });
    await board.checkpoints.place(lead, later.id, [], [], 'C1');
    expect((await cli('checkpoint', 'show', later.id)).out).toContain(
      'it comes after C1'
    );
    await cli('checkpoint', 'drop', later.id);

    fs.writeFileSync(path.join(root, 'design.md'), 'A page\n');
    await finish('T1');
    const inbox = (await cli('inbox', 'list')).out;
    expect(inbox).toContain('reached checkpoint C1');
    await eventually(async () =>
      expect((await cli('checkpoint', 'show')).out).toMatch(
        /added\s+\+1 -0\s+design\.md/
      )
    );
    const asks = await json('checkpoint', 'change', 'Make it blue');
    expect(asks).toMatchObject({ taskId: 'T3', checkpoint: { id: 'C1' } });
    await finish('T3');
    await json('checkpoint', 'stop');
    expect(project().status).toBe('paused');
    await json('project', 'resume');
    asked = [];
    expect((await cli('checkpoint', 'approve')).out).toContain('Approved C1');
    expect(asked[0]).toContain('Approve the work at C1');
    expect((await json('checkpoint', 'list'))[0].status).toBe('passed');
    expect((await cli('checkpoint', 'approve', 'C1')).code).toBe(EXIT.conflict);
    // Its owner has it now, whatever it makes of it
    expect((await json('task', 'show', 'T2')).status).not.toBe('todo');
  });

  it("puts a project's work in the user's own git", async () => {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Ada');
    git('config', 'user.email', 'ada@example.com');
    fs.writeFileSync(path.join(root, 'page.html'), 'one\n');
    git('add', 'page.html');
    git('commit', '-qm', 'Mine');
    await json('approve', 'team');
    await submitPlan();
    await json('approve', 'plan');
    expect((await cli('git', 'list')).out).toContain('No commits yet');
    expect((await cli('git', 'push')).code).toBe(EXIT.conflict);
    fs.writeFileSync(path.join(root, 'page.html'), 'two\n');
    fs.writeFileSync(path.join(root, 'other.html'), 'other\n');
    await json('git', 'sign-off', 'off');

    const dry = await cli('git', 'commit', '--dry-run');
    expect(dry.out).toContain('~ page.html');
    expect(dry.out).toContain('+ other.html');
    expect(dry.out).toContain('By Ada <ada@example.com>');
    expect(dry.out).toContain('still at work');
    expect(git('branch', '--list', 'ai-office/*')).toBe('');

    asked = [];
    const made = await cli(
      ...['git', 'commit', '--branch', 'pages'],
      ...['--file', 'page.html', '--message', 'Two']
    );
    expect(asked[0]).toContain('to pages in your own git');
    expect(made.out).toContain('(C1) on pages');
    expect(git('log', '-1', '--format=%B', 'pages')).toBe('Two');
    expect((await json('git', 'list')).items).toMatchObject([
      { id: 'C1', branch: 'pages', files: 1 },
    ]);

    const there = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-there-'));
    try {
      execFileSync('git', ['init', '-q', '--bare', there]);
      git('remote', 'add', 'origin', there);
      const wrong = await cli('git', 'push', '--remote', 'elsewhere');
      expect(wrong.err).toContain('--remote: origin');
      asked = [];
      const pushed = await cli('git', 'push');
      expect(pushed.out).toContain('Pushed');
      expect(pushed.out + pushed.err).toContain(
        'commit of your own goes along'
      );
      expect(pushed.out + pushed.err).toMatch(/[0-9a-f]{10} Mine/);
      expect(asked[0]).toContain('and 1 of your own before it');
      expect(asked[0]).toContain(`the branch pages at ${there}`);
      expect(asked[0]).toContain("can't be taken back");
      expect((await cli('git', 'list')).out).toContain(there);
    } finally {
      fs.rmSync(there, { recursive: true, force: true });
    }
  });

  it('compares save points and goes back to one', async () => {
    expect((await cli('save-point', 'list')).out).toContain('No save points');
    expect((await cli('save-point', 'diff')).err).toContain('no save points');

    fs.writeFileSync(path.join(root, 'page.html'), 'one\n');
    fs.writeFileSync(path.join(root, '.gitignore'), 'mine.txt\n');
    fs.writeFileSync(path.join(root, 'mine.txt'), 'mine\n');
    await json('approve', 'team');
    await submitPlan();
    await json('approve', 'plan');
    fs.writeFileSync(path.join(root, '.gitignore'), '');
    // The text of a worker, which could else drive the terminal
    fs.writeFileSync(path.join(root, 'page.html'), 'two\u001b[2J\n');
    fs.writeFileSync(path.join(root, '.env'), 'KEY=1');

    const running = await cli('save-point', 'restore', 'S1');
    expect(running.code).toBe(EXIT.conflict);
    expect(running.err).toContain('ai-office project pause');
    await json('project', 'pause');
    await eventually(() =>
      expect(app.ceo.getStatus().scheduler.running).toEqual([])
    );

    expect((await cli('save-point', 'list')).out).toContain('Plan approved');
    const diff = await cli('save-point', 'diff', '--patch');
    expect(diff.out).toMatch(/changed\s+\+1 -1\s+page\.html/);
    expect(diff.out).toContain('-one');
    expect(diff.out).toContain('+two?[2J');
    expect(diff.out).not.toContain('\u001b[2J');
    expect(
      (await json('save-point', 'diff', '--file', 'other.html')).count
    ).toBe(0);

    const patch = path.join(home, 'changes.patch');
    await cli('save-point', 'diff', '--output', patch);
    expect(fs.readFileSync(patch, 'utf8')).toContain('+two\u001b[2J');
    fs.writeFileSync(path.join(root, '.gitignore'), 'hid\u001bden/\n');
    fs.mkdirSync(path.join(root, 'hid\u001bden'));
    fs.writeFileSync(path.join(root, 'hid\u001bden', 'x'), 'x');
    const hides = await cli('save-point', 'diff');
    expect(hides.out).toContain('Changed since S1: .gitignore. That hides 1');
    expect(hides.out).toContain('hid?den/ (1 file)');
    fs.rmSync(path.join(root, '.gitignore'));
    fs.rmSync(path.join(root, 'hid\u001bden'), { recursive: true });

    const dry = await json('save-point', 'restore', 'S1', '--dry-run');
    expect(dry).toMatchObject({ changes: { count: 2 }, blocked: [] });
    answer = false;
    asked = [];
    const declined = await cli('save-point', 'restore', 's1');
    expect(declined.out).toContain('Nothing was changed.');
    expect(declined.out + declined.err).toContain('page.html');
    expect(declined.out + declined.err).toMatch(
      /Left out of S1, so they stay as they are now:\n +mine\.txt/
    );
    expect(asked[0]).toContain('your own changes included');
    expect(fs.readFileSync(path.join(root, 'page.html'), 'utf8')).toContain(
      'two'
    );

    answer = true;
    const restored = await cli('save-point', 'restore', 'S1');
    expect(restored.code).toBe(EXIT.ok);
    expect(restored.out).toContain('ai-office save-point restore S2');
    expect(fs.readFileSync(path.join(root, 'page.html'), 'utf8')).toBe('one\n');
    const listed = await cli('save-point', 'list');
    expect(listed.out).toContain('Before going back to S1');
    expect(listed.out).toContain('.env (can hold keys)');
    expect((await cli('save-point', 'restore', 'S9')).code).toBe(EXIT.notFound);
  });

  it('shows the files of a project and saves them here', async () => {
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src', 'a.js'), 'one\u001b[2J\r\n\ttwo\n');
    fs.writeFileSync(path.join(root, 'raw.bin'), Buffer.from([0, 255]));
    fs.writeFileSync(path.join(root, '.env'), 'KEY=1');

    // Also before the plan, when there is no save point
    const listed = await cli('file', 'list');
    expect(listed.out).toMatch(/folder\s+src\/[^]*2 B\s+raw\.bin/);
    expect(listed.out).toContain('.env (can hold keys)');
    expect((await json('file', 'list', './src/')).entries).toEqual([
      { path: 'src/a.js', type: 'file', size: 14 },
    ]);
    expect((await cli('file', 'show', 'src/a.js')).out).toBe(
      'one?[2J\n\ttwo\n'
    );
    expect((await cli('file', 'show', 'raw.bin')).out).toContain(
      'ai-office file download raw.bin'
    );
    for (const wrong of ['.env', 'src', 'none']) {
      expect((await cli('file', 'show', wrong)).code).toBe(EXIT.notFound);
    }
    expect((await cli('file', 'show', '../x')).err).toContain(
      'is not a path in the project'
    );

    const out = path.join(root, 'out');
    fs.mkdirSync(out);
    await json('file', 'download', 'raw.bin', '--output', out);
    const saved = path.join(out, 'raw.bin');
    expect(fs.readFileSync(saved)).toEqual(Buffer.from([0, 255]));
    fs.writeFileSync(saved, 'mine');
    answer = false;
    await cli('file', 'download', 'raw.bin', '--output', saved);
    expect(fs.readFileSync(saved, 'utf8')).toBe('mine');
    answer = true;
    await cli('file', 'download', 'raw.bin', '--output', saved);
    expect(fs.statSync(saved).size).toBe(2);
    expect(
      (await cli('file', 'download', 'raw.bin', '--output', 'no/where')).err
    ).toContain('There is no folder');
  });

  it('opens files on this computer, and nowhere else', async () => {
    fs.writeFileSync(path.join(root, 'a.md'), 'one');
    const real = fs.realpathSync(root);
    const zed = '/Applications/Zed.app';

    expect(await json('file', 'editors')).toMatchObject({ editor: 'zed' });
    expect((await cli('file', 'open', './a.md')).out).toContain(
      'Opened a.md in Zed.'
    );
    await json('file', 'editors', '--use', 'textedit');
    await json('file', 'open', 'a.md', '--editor', 'zed');
    expect((await json('file', 'open', 'a.md')).program).toBe('TextEdit');
    await json('file', 'reveal', 'a.md');
    await json('file', 'reveal');
    expect(opened).toEqual([
      ['-a', zed, path.join(real, 'a.md')],
      ['-a', zed, path.join(real, 'a.md')],
      ['-a', '/Applications/TextEdit.app', path.join(real, 'a.md')],
      ['-R', path.join(real, 'a.md')],
      ['-a', 'Finder', real],
    ]);
    opened = [];

    const missing = await cli('file', 'editors', '--use', 'vscode');
    expect(missing.err).toContain('was not found');
    expect((await cli('file', 'open', 'none')).code).toBe(EXIT.notFound);

    const ssh = await runCli(['file', 'open', 'a.md'], {
      home,
      cwd: root,
      env: { SSH_CONNECTION: '1' },
    });
    expect(ssh.err).toContain('over SSH');
    // A laptop with an office of its own, and a tunnel to this one
    const laptop = path.join(root, 'laptop');
    fs.mkdirSync(laptop);
    fs.writeFileSync(path.join(laptop, 'desktop-proof'), 'its own');
    const tunnel = await runCli(['file', 'open', 'a.md', '-p', projectId], {
      home: laptop,
      cwd: root,
      env: {
        AI_OFFICE_URL: readEndpoint(home)!.url,
        AI_OFFICE_TOKEN: readCredentials(path.join(home, 'credentials')),
      },
    });
    expect(tunnel.err).toContain("sits at the office's own computer");
    expect(tunnel.code).not.toBe(EXIT.ok);
    expect(opened).toEqual([]);
  });

  it('opens what changed as a patch', async () => {
    fs.writeFileSync(path.join(root, 'a.md'), 'one\n');
    await json('approve', 'team');
    await submitPlan();
    await json('approve', 'plan');
    fs.writeFileSync(path.join(root, 'a.md'), 'two\n');
    expect((await json('save-point', 'diff', '--open')).program).toBe('Zed');
    const file = opened[0]![2]!;
    expect(path.dirname(file)).toBe(path.join(home, 'opened'));
    expect(fs.readFileSync(file, 'utf8')).toContain('+two');
  });

  it('writes to agents and answers in the thread', async () => {
    await json('approve', 'team');
    const [, coder] = workers().map(w => w.getConfig());
    const sent = await json(
      'message',
      'send',
      `worker:${coder!.name}`,
      'Use SQLite',
      '--project',
      projectId
    );
    expect(await json('message', 'show', sent.id)).toMatchObject({
      from: 'user',
      subject: 'Use SQLite',
      markdown: 'Use SQLite',
    });
    const reply = await json('message', 'reply', sent.id, 'Or Postgres');
    expect(reply.threadId).toBe(sent.threadId);
    expect(await json('message', 'list', '--from', 'user')).toHaveLength(2);

    const piped = await runCli(['message', 'send', 'ceo', '-', '--json'], {
      home,
      read: async () => 'From a pipe\n',
    });
    expect(piped.code).toBe(EXIT.ok);
    // The CEO answers a request, and does nothing with a note
    const asked = JSON.parse(piped.out) as { id: string };
    expect(await json('message', 'show', asked.id)).toMatchObject({
      intent: 'request',
    });
    const followed = await json('message', 'reply', asked.id, 'And then?');
    expect(await json('message', 'show', followed.id)).toMatchObject({
      to: 'ceo',
      intent: 'request',
    });
    const note = await json(
      'message',
      'send',
      'ceo',
      'Hi',
      '--intent',
      'inform'
    );
    expect(await json('message', 'show', note.id)).toMatchObject({
      intent: 'inform',
    });
    // Without `-`, stdin is not waited for: it may never be written to
    const unasked = await runCli(['message', 'send', 'ceo'], {
      home,
      read: () => new Promise<string>(() => {}),
    });
    expect(unasked.code).toBe(EXIT.usage);
    expect((await cli('message', 'send', 'nobody', 'hi')).code).toBe(
      EXIT.usage
    );
  });

  it('moves a worker and the CEO to another backend or model', async () => {
    await json('approve', 'team');
    const coder = workers()[1]!.getConfig();
    const [{ id: shipped }] = await json('backend', 'list');
    await json('backend', 'add', 'spare', '--type', 'ollama');

    const moved = await json(
      'worker',
      'update',
      coder.name,
      '--backend',
      'spare',
      '--model',
      'm2'
    );
    expect(moved).toMatchObject({ backend: 'spare', model: 'm2' });
    const record = await app.office.getDatabase().workers.get(coder.id);
    expect(record?.config).toMatchObject({ backend: 'spare', model: 'm2' });
    expect(
      (await cli('worker', 'update', coder.name, '--backend', 'nothing')).code
    ).not.toBe(0);
    expect((await cli('worker', 'update', coder.name)).code).toBe(EXIT.usage);

    expect(await json('ceo', 'show')).toMatchObject({ backend: shipped });
    expect(await json('ceo', 'update', '--model', 'bigger')).toMatchObject({
      backend: shipped,
      model: 'bigger',
    });
    const saved = fs.readFileSync(
      path.join(home, 'positions', 'ceo.yaml'),
      'utf8'
    );
    expect(saved).toContain('model: bigger');
    expect(app.ceo.getStatus().ceo.model).toBe('bigger');
    expect((await cli('ceo', 'update', '--backend', 'nothing')).code).not.toBe(
      0
    );
  });

  it("exports a worker's history, after it is gone too", async () => {
    await json('approve', 'team');
    const coder = workers()[1]!.getConfig();
    const history = app.office.getDatabase().conversations;
    await history.append(coder.id, 'user', 'Build the page', undefined, 'T1');
    await history.append(coder.id, 'assistant', 'Built it', undefined, 'T1');
    await history.append(coder.id, 'user', 'Status?');
    // A turn that acted and said nothing still shows what it did
    await history.append(coder.id, 'assistant', '', {
      actions: ['task_update with task_id T1, status done'],
    });
    await json('worker', 'terminate', coder.name);

    const shown = await cli('worker', 'export', coder.name);
    expect(shown.code).toBe(EXIT.ok);
    expect(shown.out).toContain(`# ${coder.name} (coder)`);
    expect(shown.out).toContain('terminated: 4 entries in 2 threads.');
    const t1 = shown.out.indexOf('## Thread `T1`');
    const main = shown.out.indexOf('## Thread `main`');
    expect(t1).toBeGreaterThan(-1);
    expect(main).toBeGreaterThan(t1);
    expect(shown.out.slice(t1, main)).toMatch(
      /### Given · .*\n\nBuild the page\n\n### Answered · .*\n\nBuilt it/
    );

    expect(shown.out.slice(main)).toMatch(
      /### Answered · .*\n\n- Called task_update with task_id T1, status done\n$/
    );

    const written = await json('worker', 'export', coder.id, '-o', 'out.md');
    expect(written).toEqual({ file: path.join(root, 'out.md'), count: 4 });
    expect(fs.readFileSync(written.file, 'utf8')).toBe(shown.out);
    expect(
      (await json('worker', 'export', coder.id)).map((e: any) => e.content)
    ).toEqual(['Build the page', 'Built it', 'Status?', '']);
    expect((await cli('worker', 'export', 'nobody')).code).toBe(EXIT.notFound);
  });

  it('confirms before ending or deleting anything', async () => {
    await json('approve', 'team');
    const coder = workers()[1]!.getConfig();
    const token = await json(
      'token',
      'create',
      '--name',
      'x',
      '--scopes',
      'read'
    );
    answer = false;
    await cli('worker', 'terminate', coder.name);
    await cli('token', 'revoke', token.id);
    const [own] = await json('token', 'list');
    const warned = await cli('token', 'revoke', own.id);
    expect(warned.out + warned.err).toContain('.ai-office/credentials');
    await cli('project', 'delete');
    expect(asked).toEqual([
      `Terminate ${coder.name} (coder) for good?`,
      'Revoke token x?',
      'Revoke token bootstrap?',
      expect.stringContaining('Delete project'),
    ]);
    expect(workers()).toHaveLength(2);
    expect(project()).toBeDefined();
    expect((await json('token', 'list')).at(-1).revokedAt).toBeUndefined();

    expect((await json('worker', 'show', coder.name)).queue).toEqual(
      expect.any(Array)
    );
    await json('worker', 'terminate', coder.name);
    await json('token', 'revoke', token.id);
    await json('project', 'delete');
    expect(app.office.getProject(projectId)).toBeUndefined();
  });

  it('shows the latest events and changes backend limits', async () => {
    const latest = await json('events', 'list', '--limit', '3');
    expect(latest).toHaveLength(3);
    const all = await json('events', 'export');
    expect(latest.at(-1).seq).toBeGreaterThanOrEqual(all.at(-1).seq - 1);

    const [{ id }] = await json('backend', 'list');
    // The shipped backend caps an answer
    const shipped = { max_tokens_per_call: 4096 };
    expect(
      await json('backend', 'limits', id, '--max-concurrent', '3')
    ).toEqual({ ...shipped, max_concurrent: 3 });
    expect(await json('backend', 'limits', id, '--rpm', '30')).toEqual({
      ...shipped,
      max_concurrent: 3,
      rpm: 30,
    });
    expect(await json('backend', 'limits', id, '--clear')).toEqual({});
  });

  it('says which models of a backend are marked private', async () => {
    await json('backend', 'add', 'far', '--type', 'openai-compatible', '--url', 'https://far.example/v1'); // prettier-ignore
    const marked = (...args: string[]) =>
      json('backend', 'private', 'far', ...args);
    expect(await marked()).toEqual({ local: false, private_models: [] });
    expect(await marked('a', 'b')).toEqual({
      local: false,
      private_models: ['a', 'b'],
    });
    expect(await marked('--all')).toMatchObject({ private_models: ['*'] });
    expect(await marked('--none')).toMatchObject({ private_models: [] });
    expect((await cli('backend', 'private', 'far', 'a', '--all')).code).not.toBe(0); // prettier-ignore
    await json('backend', 'remove', 'far');
  });

  it('says what credit is left, or why that is not known', async () => {
    await json('backend', 'add', 'claude', '--type', 'anthropic', '--api-key', 'k'); // prettier-ignore
    expect(await json('backend', 'credit', 'claude')).toMatchObject([
      { backend: 'claude', state: 'other_key' },
    ]);
    // Ends by itself, as nothing will change
    const { out } = await cli('backend', 'credit', '--now', '--watch');
    expect(out).toContain('claude: Anthropic');
    expect(out).toContain('https://platform.claude.com/');
    expect(out).toContain('uses no credit');
    expect((await cli('backend', 'credit', 'nothing')).code).not.toBe(0);
    await json('backend', 'remove', 'claude');
  });

  it('says which models of a backend can see images', async () => {
    const [{ id }] = await json('backend', 'list');
    const vision = (...args: string[]) =>
      json('backend', 'vision', id, ...args);
    expect(await vision()).toEqual({ vision_models: null });
    expect(await vision('a-vl', 'b-vl')).toEqual({
      vision_models: ['a-vl', 'b-vl'],
    });
    expect(await vision()).toEqual({ vision_models: ['a-vl', 'b-vl'] });
    expect(await vision('--all')).toEqual({ vision_models: ['*'] });
    expect(await vision('--none')).toEqual({ vision_models: [] });
    expect(await vision('--default')).toEqual({ vision_models: null });
    const both = await cli('backend', 'vision', id, 'a-vl', '--none');
    expect(both.code).not.toBe(0);
  });

  it('removes a backend nothing uses, and refuses one in use', async () => {
    const [{ id: shipped }] = await json('backend', 'list');
    await json('backend', 'add', 'spare', '--type', 'ollama');

    expect(await json('backend', 'remove', 'spare')).toEqual({ success: true });
    const ids = (await json('backend', 'list')).map(
      (b: { id: string }) => b.id
    );
    expect(ids).not.toContain('spare');

    const refused = await cli('backend', 'remove', shipped, '--json');
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('The CEO uses it');
    const still = (await json('backend', 'list')).map(
      (b: { id: string }) => b.id
    );
    expect(still).toContain(shipped);

    const missing = await cli('backend', 'remove', 'nothing', '--json');
    expect(missing.code).not.toBe(0);
  });
});

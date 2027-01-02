/**
 * Every command of the CLI with `--json`, from "another machine": a home of
 * its own, over HTTPS, with a token and the daemon's certificate pinned.
 */
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import type { TLSSocket } from 'tls';
import { WebSocket } from 'ws';
import { buildCli } from '@svanschooten/ai-office-cli/program';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import { TestOffice } from './harness';
import { fakeMcp } from '../helpers/fake-mcp';

/** Every command that can be run, as the CLI declares them. */
function allCommands(): string[] {
  const { program } = buildCli({
    env: {},
    cwd: '/',
    interrupted: () => new AbortController().signal,
    io: { out: () => {}, err: () => {} },
  });
  const leaves = (command: typeof program, name: string): string[] => {
    const visible = command.createHelp().visibleCommands(command);
    if (visible.length === 0) return [name];
    return visible.flatMap(c =>
      leaves(c, name === '' ? c.name() : `${name} ${c.name()}`)
    );
  };
  return leaves(program, '');
}

describe('the CLI against a remote office', () => {
  let office: TestOffice;
  let laptop: string;
  const ran = new Set<string>();
  const remote: NodeJS.ProcessEnv = {};

  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['remote.yaml', 'happy.yaml'],
      config: {
        server: { tls: 'self-signed', rate_limit_per_minute: 0 },
      },
    });
    laptop = path.join(office.work, '..', 'laptop');
    remote['AI_OFFICE_HOME'] = laptop;
    // No port of the daemon's: only the context says where it is
    remote['AI_OFFICE_PORT'] = '';
  });
  afterAll(() => office?.destroy());

  // The steps build on each other: after a failure, the rest would only fail
  // for its sake
  let failed = false;
  beforeEach(context => {
    if (failed) context.skip();
  });
  afterEach(context => {
    if (context.task.result?.state === 'fail') failed = true;
  });

  // What the steps pass on
  let fingerprint = '';
  let token = '';
  let url = '';
  let done = '';

  /** A project, analysed; its folder is on the daemon's machine. */
  async function create(name: string): Promise<string> {
    const folder = path.join(office.work, name);
    fs.mkdirSync(folder);
    const { projectId } = await cli(
      'project',
      'create',
      'Write a post',
      '--name',
      name,
      '--dir',
      folder
    );
    await office.event('project.analyzed', { projectId });
    return projectId as string;
  }

  /** Run on the daemon's machine. */
  async function local<T = any>(...args: string[]): Promise<T> {
    note(args);
    return office.cli<T>(...args);
  }

  function note(args: string[]): void {
    const words = args.join(' ');
    const name = allCommands()
      .filter(c => words === c || words.startsWith(`${c} `))
      .sort((a, b) => b.length - a.length)[0];
    if (name !== undefined) ran.add(name);
  }

  /** Run from the laptop; the answer must be JSON. */
  async function cli<T = any>(...args: string[]): Promise<T> {
    note(args);
    const result = await office.runCli(args, laptop, remote);
    expect(result.code, `${args.join(' ')}\n${result.err}`).toBe(0);
    // Commands that stream print one value per line
    return (
      args[1] === 'logs'
        ? result.out
            .trim()
            .split('\n')
            .map(line => JSON.parse(line))
        : JSON.parse(result.out)
    ) as T;
  }

  it('connects with a token and the pinned certificate', async () => {
    fs.mkdirSync(laptop);
    ({ fingerprint } = await local('tls', 'fingerprint'));
    await local('office', 'status');
    ({ token } = await local(
      'token',
      'create',
      '--name',
      'laptop',
      '--scopes',
      'read,interact,approve,admin'
    ));
    url = readEndpoint(office.home)!.url.replace('127.0.0.1', 'localhost');
    remote['OFFICE_TOKEN'] = token;
    await cli(
      'context',
      'add',
      'office',
      '--url',
      url,
      '--fingerprint',
      fingerprint,
      '--token-env',
      'OFFICE_TOKEN'
    );
    await cli('context', 'list');
    await cli('context', 'use', 'office');
  });

  it('manages the office, backends and positions', async () => {
    await cli('status');
    await cli('office', 'status');
    await cli('office', 'doctor');
    expect(await cli('office', 'quad9')).toMatchObject({ quad9: true });
    await cli('office', 'logs', '-n', '5');
    await cli('backend', 'list');
    await cli('backend', 'test', 'lmstudio');
    await cli('backend', 'add', 'spare', '--type', 'ollama');
    await cli('backend', 'update', 'spare', '--url', 'http://127.0.0.1:9');
    await cli('backend', 'limits', 'spare', '--max-concurrent', '2');
    await cli('backend', 'vision', 'spare', 'some-vl');
    await cli('backend', 'private', 'spare', 'some-vl');
    await cli('backend', 'resume', 'spare');
    // It runs on this machine, so no provider is asked
    expect(await cli('backend', 'credit', 'spare')).toMatchObject([
      { backend: 'spare', state: 'not_told' },
    ]);
    await cli('backend', 'remove', 'spare');
    // A pasted key goes to secrets.yaml alone, even when the test fails;
    // the backend points nowhere, so nothing leaves this machine
    await cli(
      'backend',
      'add',
      'claude',
      '--type',
      'anthropic',
      '--url',
      'http://127.0.0.1:9/v1'
    );
    note(['backend', 'connect']);
    const connect = await office.runCli(
      ['backend', 'connect', 'anthropic', '--id', 'claude', '--api-key', '-'],
      laptop,
      remote,
      'sk-ant-e2e-secret\n'
    );
    expect(connect.code).not.toBe(0);
    expect(connect.err).toContain('is saved, but it does not answer');
    const configDir = path.join(office.home, 'config');
    const secrets = path.join(configDir, 'secrets.yaml');
    expect(fs.readFileSync(secrets, 'utf8')).toContain('sk-ant-e2e-secret');
    expect(fs.statSync(secrets).mode & 0o777).toBe(0o600);
    expect(
      fs.readFileSync(path.join(configDir, 'backends.yaml'), 'utf8')
    ).not.toContain('sk-ant-e2e-secret');
    const listed = await cli('backend', 'list');
    expect(JSON.stringify(listed)).not.toContain('sk-ant-e2e-secret');
    expect(listed).toContainEqual(
      expect.objectContaining({ id: 'claude', api_key_source: 'secret' })
    );
    await cli('backend', 'remove', 'claude');
    expect(fs.readFileSync(secrets, 'utf8')).not.toContain('sk-ant-e2e-secret');
    await cli('model', 'list', '--backend', 'lmstudio');

    // Refused before a search is tried, so nothing leaves this machine
    note(['web-search', 'connect']);
    fs.writeFileSync(
      path.join(office.home, 'config', 'api-key-variables.txt'),
      'NO_SUCH_KEY\n'
    );
    const keyless = await office.runCli(
      ['web-search', 'connect', 'tavily', '--api-key-env', 'NO_SUCH_KEY'],
      laptop
    );
    expect(keyless.code).not.toBe(0);
    expect(keyless.err).toContain('NO_SUCH_KEY is not set');
    await cli('web-search', 'show');
    await cli('web-search', 'disconnect');
    await cli('position', 'list');
    await cli('position', 'show', 'writer');
    await cli('position', 'follow-ceo');
    const { file } = await cli<{ file: string }>(
      'position',
      ...['new', 'reviewer', '--from', 'writer']
    );
    fs.appendFileSync(file, '\nexecution:\n  network: own_network\n');
    await vi.waitFor(
      async () =>
        expect(await cli('position', 'show', 'reviewer')).toMatchObject({
          ownNetworkWaits: true,
        }),
      { timeout: 20_000, interval: 500 }
    );
    expect(await cli('position', 'allow-network', 'reviewer')).toEqual({
      allowed: true,
    });
    await cli('position', 'allow-network', 'reviewer', '--withdraw');
    expect(await cli('position', 'show', 'reviewer')).toMatchObject({
      ownNetworkWaits: true,
    });
    await cli('position', 'validate');
    await cli('playbook', 'list');
    await cli('playbook', 'show', 'write-tests');
    await cli('playbook', 'validate');
    // Off first, so that no test goes to the website
    expect(await cli('benchmark', 'shared', 'off')).toMatchObject({
      enabled: false,
    });
    await cli('benchmark', 'list');
    await cli('benchmark', 'show', 'haiku');
    // The haikus of the results that come with the office
    const pair = await cli('benchmark', 'compare', 'haiku');
    expect(JSON.stringify(pair)).not.toMatch(/model|result/);
    const judged = await cli('benchmark', 'verdict', pair.id, 'equal');
    expect(judged.a.model).not.toBe(judged.b.model);
    expect(await cli('benchmark', 'verdicts')).toMatchObject({
      judged: [{ id: pair.id, verdict: 'equal' }],
    });
    expect(await cli('benchmark', 'status')).toMatchObject({ items: [] });
    expect(await cli('benchmark', 'stop')).toBeNull();
    // What only the office's machine can tell
    expect(
      await cli(
        ...['benchmark', 'run', '--background', '--dry-run'],
        // No containers, which a Mac in CI has none of
        ...['--tests', 'haiku']
      )
    ).toMatchObject({ what: expect.stringContaining('Your own office') });
    const lesson = async (...args: string[]) =>
      ((await cli('lesson', ...args)) as { id: string }).id;
    const ids = [
      await lesson('add', 'writer', 'Name your sources'),
      await lesson('add', 'writer', 'Say where a fact is from'),
    ];
    ids[0] = await lesson('edit', ids[0]!, 'Name every source');
    const merged = await lesson('merge', ...ids, '--text', 'Cite each fact');
    expect(await cli('lesson', 'list')).toMatchObject({
      lessons: [{ id: merged, text: 'Cite each fact', used: true }],
    });
    await cli('lesson', 'remove', merged);
  });

  it('takes projects through approvals and rejections', async () => {
    const dropped = await create('dropped');
    await cli('reject', 'team', dropped);
    await cli('project', 'delete', dropped);

    done = await create('done');
    await cli('project', 're-evaluate', done);
    await office.event('project.analyzed', { projectId: done }, 2);
    await cli('reject', 'team', done, '--reason', 'Think again');
    await office.event('project.analyzed', { projectId: done }, 3);
    await cli('project', 'answer', '1', 'Our customers', done);
    await cli('project', 'dismiss', '2', done);
    expect(await cli('project', 'questions', done)).toMatchObject({
      questions: [
        { question: 'Who reads the post?', answer: 'Our customers' },
        { question: 'The tone is not given', dismissed: true },
      ],
    });
    expect((await cli('project', 'team', done)).slots).not.toHaveLength(0);
    await cli('approve', 'team', done);
    await office.status(done, 'awaiting_plan_approval');
    expect((await cli('project', 'plan', done)).empty).toBe(false);
    await cli('reject', 'plan', done, '--reason', 'Shorter');
    await office.status(done, 'awaiting_plan_approval', 2);
    await cli('approve', 'plan', done);
    // The writer's model takes its time: the project stays at work
    await office.called('slow');
    await cli('project', 'list');
    await cli('project', 'show', done);
    await cli('project', 'status', done);
    await cli('project', 'lessons', 'on', done);
    await cli('project', 'checkpoints', '3', done);
    // As the office drafts them; how it does is in the unit tests
    const database = new OfficeDatabase(path.join(office.home, 'office.db'));
    const draft = { projectId: done, taskId: 'T1', review: 'No sources.' };
    await database.lessonProposals.save(done, 0, [
      { ...draft, position: 'writer', text: 'Name your sources' },
      { ...draft, position: 'writer', text: 'Write in capitals' },
    ]);
    await database.close();
    const proposals = (await cli('lesson', 'proposals')) as {
      id: string;
      text: string;
    }[];
    const idOf = (text: string) => proposals.find(p => p.text === text)!.id;
    await cli('lesson', 'reject', idOf('Write in capitals'));
    await cli('lesson', 'approve', idOf('Name your sources'));
    expect(await cli('lesson', 'proposals')).toEqual([]);
    expect(await cli('lesson', 'list', '--project', done)).toMatchObject({
      lessons: [{ text: 'Name your sources', level: 'project' }],
    });
    await cli('project', 'budget', done, '--tokens', '1000000');
    await cli('board', 'show', done);
    await cli('task', 'list', '--project', done);
    await cli('task', 'show', 'T1', '--project', done);
    // The user mended the script of a check
    const { rootDirectory } = (await cli('project', 'show', done)) as {
      rootDirectory: string;
    };
    const checks = path.join(rootDirectory, '.ai-office', 'checks.yaml');
    const script = path.join(rootDirectory, 'check.js');
    fs.mkdirSync(path.dirname(checks), { recursive: true });
    fs.writeFileSync(
      checks,
      'checks:\n  - id: site\n    command: node check.js\n'
    );
    fs.writeFileSync(script, 'broken');
    const accept = () =>
      cli('task', 'accept-script', 'site', '--project', done);
    expect(await accept()).toEqual({ files: [] });
    fs.writeFileSync(script, 'mended');
    expect(await accept()).toEqual({ files: ['check.js'] });
    fs.rmSync(checks);
  });

  it('controls workers, staff, the inbox and messages', async () => {
    const writer = await office.worker('writer');
    const manager = await office.worker('project-manager');
    await cli('worker', 'list');
    await cli('worker', 'show', writer.name);
    await cli('worker', 'pause', writer.name);
    await cli('worker', 'resume', writer.name);
    await cli('worker', 'reload', writer.name);
    // Onto the backend it is on, so the scripted answers stay the same
    await cli('worker', 'update', writer.name, '--backend', 'lmstudio');
    await cli('ceo', 'show');
    await cli('ceo', 'update', '--backend', 'lmstudio');
    await cli('project', 'pause', done);
    await cli('project', 'resume', done);

    const pm = `worker:${manager.id}`;
    for (const staffAnswer of ['approve', 'reject']) {
      await cli('message', 'send', pm, 'We need a proofreader');
      const requested = await office.event(
        'staff.requested',
        {},
        staffAnswer === 'approve' ? 1 : 2
      );
      const { requestId } = requested.data as { requestId: string };
      await cli(staffAnswer, 'staff', requestId);
    }
    await cli('message', 'send', pm, 'Ask me about the title');
    const question = await office.inboxItem('Which title');
    await cli('inbox');
    await cli('inbox', 'list');
    await cli('inbox', 'show', question.id);
    await cli('inbox', 'reply', question.id, 'Offices');
    await cli('message', 'send', pm, 'Ask me about the title');
    await office.event('message.sent', { to: 'user' }, 2);
    const again = await office.inboxItem('Which title');
    await cli('inbox', 'dismiss', again.id);
    await cli('notifications', 'show');
    await cli('notifications', 'set', 'budgets', 'sound');
    await cli('notifications', 'off', 'budgets');
    await cli('notifications', 'on', 'budgets');
    // Only a browser turns one on, and nothing here may send to a push service
    expect(await cli('notifications', 'phone', 'list')).toEqual([]);
    for (const what of ['test', 'remove']) {
      const phone = ['notifications', 'phone', what, 'nobody'];
      note(phone);
      expect((await office.runCli(phone, laptop, remote)).code).toBe(3);
    }
    // It says so when there is no terminal to show it; a Mac needs none
    const test = ['notifications', 'test', 'approvals'];
    note(test);
    const tested = await office.runCli(test, laptop, remote);
    expect(tested.code, tested.err).toBe(process.platform === 'darwin' ? 0 : 1);

    const messages = await cli<{ id: string }[]>('message', 'list', '--to', pm);
    await cli('message', 'show', messages[0]!.id);
    await cli('message', 'reply', messages[0]!.id, 'Noted');
    note(['worker', 'chat']);
    const chat = await office.runCli(
      ['worker', 'chat', manager.name],
      laptop,
      remote,
      'Are you there?\n'
    );
    expect(chat.code, chat.err).toBe(0);
    expect(chat.out).toContain('I am here.');

    const at = ['--project', done];
    expect(
      await cli('checkpoint', 'add', 'the texts are written', ...at)
    ).toMatchObject({ id: 'C1', status: 'open' });
    await cli('checkpoint', 'edit', 'C1', '--after', 'T1', ...at);
    await cli('task', 'cancel', 'T1', '--project', done);
    expect(await cli('checkpoint', 'show', ...at)).toMatchObject({
      status: 'waiting',
      cancelled: ['T1'],
    });
    await cli('checkpoint', 'stop', ...at);
    await cli('project', 'resume', done);
    const { taskId } = await cli<{ taskId: string }>(
      ...['checkpoint', 'change', 'Shorter, please', ...at]
    );
    await cli('task', 'cancel', taskId, ...at);
    await cli('checkpoint', 'approve', ...at);
    await cli('checkpoint', 'add', 'design', '--notify', ...at);
    await cli('checkpoint', 'drop', 'C2', ...at);
    expect(await cli('checkpoint', 'list', ...at)).toMatchObject([
      { id: 'C1', status: 'passed' },
    ]);
    await cli('worker', 'terminate', writer.name);
    // A terminated worker's history is still there
    await cli('worker', 'export', writer.name);
    await cli('project', 'pause', done);
    // S1 is of the approved plan; the files are the daemon's
    expect(await cli('save-point', 'list', '--project', done)).toMatchObject([
      { id: 'S1', reason: 'start' },
      // Reached twice, with a change in between
      { id: 'S2', reason: 'checkpoint', checkpoint: 'C1' },
      { id: 'S3', reason: 'checkpoint', checkpoint: 'C1' },
    ]);
    fs.writeFileSync(path.join(office.work, 'done', 'later.txt'), 'later\n');
    expect(await cli('save-point', 'diff', '--project', done)).toMatchObject({
      from: 'S1',
      files: expect.arrayContaining([
        expect.objectContaining({ path: 'later.txt', change: 'added' }),
      ]),
    });
    // On the laptop now, from the office's machine
    const saved = path.join(laptop, 'later.txt');
    await cli('file', 'list', '--project', done);
    await cli('file', 'show', 'later.txt', '--project', done);
    await cli(
      ...['file', 'download', 'later.txt', '--project', done],
      ...['--output', saved]
    );
    expect(fs.readFileSync(saved, 'utf8')).toBe('later\n');
    // It would open on the office's machine, where nobody sits
    await cli('file', 'editors');
    for (const command of [
      ['file', 'open', 'later.txt'],
      ['file', 'reveal'],
      ['save-point', 'diff', '--open'],
    ]) {
      note(command);
      const refused = await office.runCli(
        [...command, '--project', done],
        laptop,
        remote
      );
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain('on another computer');
    }
    // Into the git of the office's machine, by the user of it
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: path.join(office.work, 'done'),
        encoding: 'utf8',
      });
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Ada');
    git('config', 'user.email', 'ada@example.com');
    const there = path.join(office.work, 'there.git');
    git('init', '-q', '--bare', there);
    git('remote', 'add', 'origin', there);
    await cli('git', 'sign-off', 'on', '--project', done);
    expect(
      await cli('git', 'commit', '--project', done, '--yes')
    ).toMatchObject({ id: 'C1' });
    await cli('git', 'list', '--project', done);
    expect(await cli('git', 'push', '--project', done, '--yes')).toMatchObject({
      pushedTo: there,
    });
    fs.rmSync(path.join(office.work, 'done', '.git'), { recursive: true });
    fs.rmSync(there, { recursive: true });
    expect(
      await cli('save-point', 'restore', 'S1', '--project', done, '--yes')
    ).toMatchObject({ before: { id: 'S4' } });
    expect(fs.existsSync(path.join(office.work, 'done', 'later.txt'))).toBe(
      false
    );
    // The daemon's folders: the path goes as it is
    const elsewhere = path.join(office.work, 'elsewhere');
    fs.cpSync(path.join(office.work, 'done'), elsewhere, { recursive: true });
    expect(await cli('project', 'move', elsewhere, done)).toMatchObject({
      rootDirectory: elsewhere,
    });
    // It can tell what that machine's folder lacks
    const bare = path.join(office.work, 'bare');
    fs.mkdirSync(bare);
    const lacking = await office.asWritten(
      ['project', 'move', bare, done],
      laptop
    );
    expect(lacking.out).toContain('The office moves no files');
    await cli('project', 'move', elsewhere, done);
    // What a link with a hidden name led to, as the office notes it
    fs.mkdirSync(path.join(elsewhere, '.ai-office'), { recursive: true });
    fs.writeFileSync(
      path.join(elsewhere, '.ai-office', 'hidden.json'),
      JSON.stringify([{ link: '.env', pattern: '.env', target: 'prod.txt' }])
    );
    expect(await cli('project', 'hidden', done)).toMatchObject([
      { target: 'prod.txt' },
    ]);
    expect(await cli('project', 'unhide', 'prod.txt', done, '--yes')).toEqual(
      []
    );
    await cli('project', 'cancel', done);
  });

  it('finishes and archives a project', async () => {
    const finished = await create('finished');
    await cli('approve', 'team', finished);
    await office.status(finished, 'awaiting_plan_approval');
    // Its writer's first turn is the scenario's last slow one
    await cli('approve', 'plan', finished);
    await office.called('slow', 4);
    const [other] = (
      await cli<{ id: string; position: string; projectId: string }[]>(
        'worker',
        'list'
      )
    ).filter(w => w.projectId === finished && w.position === 'writer');
    // Interrupted, its task comes again and is done this time
    await cli('worker', 'pause', other!.id);
    await cli('worker', 'resume', other!.id);
    await office.status(finished, 'completed');
    expect((await cli('project', 'accept', finished)).acceptedAt).toBeDefined();
    expect(await cli('project', 'results')).toContainEqual(
      expect.objectContaining({ id: finished, activeMs: expect.any(Number) })
    );
    const asked = await cli(
      'project',
      'change',
      'Another title',
      finished,
      '--cost',
      '1',
      '--yes'
    );
    expect(asked.project.status).toBe('executing');
    await cli('project', 'cancel', finished);
    await cli('project', 'archive', finished);
  });

  it('has one worker do a small job', async () => {
    const notes = path.join(office.work, 'notes');
    fs.mkdirSync(notes);
    // A file on the laptop, sent over the token
    const wishes = path.join(office.work, 'wishes.txt');
    fs.writeFileSync(wishes, 'Be short.');
    const { id } = await cli(
      ...['job', 'start', 'Sum it up', '--dir', notes, '--attach', wishes]
    );
    expect(await cli('job', 'list')).toMatchObject([{ id, kind: 'job' }]);
    const [file] = await cli('attachment', 'list', id);
    expect(file.path).toBe('.ai-office/attachments/wishes.txt');
    await cli('attachment', 'delete', file.id, id);
    await cli('job', 'continue', id, 'Leave out the drafts');
    expect((await cli('job', 'to-project', id)).kind).toBeUndefined();
    // And back, before its team is hired
    await office.status(id, 'proposed');
    expect((await cli('job', 'from-project', id, '--yes')).kind).toBe('job');
    await cli('project', 'cancel', id);
  });

  it('makes a backup, lists it and checks it', async () => {
    const folder = path.join(office.work, 'backups');
    fs.mkdirSync(folder);
    expect(await cli('backup', 'folder', folder, '--yes')).toEqual({ folder });
    expect(await cli('backup', 'keep', 'last', '3')).toMatchObject({ last: 3 });
    const { name } = await cli('backup', 'make');
    expect((await cli('backup', 'list')).items).toMatchObject([{ name }]);
    expect(await cli('backup', 'check', name)).toMatchObject({ usable: true });
  });

  it('remembers what the user tells it', async () => {
    const { id } = await cli('memory', 'add', 'I write British English');
    await cli('memory', 'edit', id, 'I write American English');
    expect((await cli('memory', 'list')).items).toMatchObject([
      { id, text: 'I write American English' },
    ]);
    const quiet = path.join(office.work, 'quiet');
    fs.mkdirSync(quiet);
    const job = await cli('job', 'start', 'Sum', '--dir', quiet, '--no-memory');
    expect(job.withoutMemory).toBe(true);
    const told = await cli('project', 'memory', 'on', job.id);
    expect(told.withoutMemory).toBeFalsy();
    const ruled = await cli('project', 'text', 'private', job.id);
    expect(ruled.textRule).toBe('private');
    expect(await cli('project', 'text', 'anywhere', '--new')).toEqual({
      textRule: 'anywhere',
    });
    await cli('project', 'cancel', job.id);
    await cli('memory', 'remove', id);
    expect((await cli('memory', 'list')).items).toEqual([]);

    // As the office drafts them; how it does is in the unit tests
    expect(await cli('memory', 'suggest', 'on')).toEqual({ propose: true });
    const database = new OfficeDatabase(path.join(office.home, 'office.db'));
    await database.memory.propose(job.id, 0, [
      { text: 'I like capitals', said: 'capitals' },
      { text: 'I like short texts', said: 'I like it short' },
    ]);
    await database.close();
    const { enabled, items } = await cli('memory', 'proposals');
    expect(enabled).toBe(true);
    expect(items).toHaveLength(2);
    await cli('memory', 'reject', items[0].id);
    const kept = await cli('memory', 'approve', items[1].id);
    expect((await cli('memory', 'list')).items).toMatchObject([
      { id: kept.id, text: 'I like short texts' },
    ]);
    await cli('memory', 'remove', kept.id);
    await cli('memory', 'suggest', 'off');
  });

  it('has a small job done at set times', async () => {
    const folder = path.join(office.work, 'weekly');
    fs.mkdirSync(folder);
    const { id } = await cli(
      'routine',
      'add',
      'Sum it up',
      '--every',
      'monday',
      '--at',
      '8:00',
      '--dir',
      folder
    );
    expect(await cli('routine', 'list')).toMatchObject([{ id, status: 'on' }]);
    expect((await cli('routine', 'pause', id)).nextAt).toBeUndefined();
    const { projectId } = await cli('routine', 'run', id);
    await cli('project', 'cancel', projectId);
    await cli('routine', 'resume', id);
    expect(await cli('routine', 'edit', id, '--at', '9:00')).toMatchObject({
      schedule: { at: ['09:00'], weekdays: ['monday'] },
    });
    expect(await cli('routine', 'show', id)).toMatchObject({
      runs: [{ number: 1, projectId }],
    });
    await cli('routine', 'remove', id);
  });

  it('reads from a service through a connection', async () => {
    const mcp = await fakeMcp();
    const folder = path.join(office.work, 'issues');
    fs.mkdirSync(folder);
    try {
      mcp.key = 'first';
      mcp.tools = [
        { name: 'look', annotations: { readOnlyHint: true } },
        { name: 'send' },
      ];
      await cli(
        ...['connection', 'add', 'desk', '--url', mcp.url],
        ...['--local', '--api-key', 'first']
      );
      const on = async () => {
        const { tools } = await cli('connection', 'show', 'desk');
        return tools
          .filter((t: { state: string }) => t.state === 'on')
          .map((t: { name: string }) => t.name);
      };
      await cli('connection', 'allow', 'desk', '--reading', '--yes');
      expect(await on()).toEqual(['look']);
      await cli('connection', 'off', 'desk', 'look');
      expect(await on()).toEqual([]);
      mcp.key = 'second';
      await cli('connection', 'key', 'desk', '--api-key', 'second');
      await cli('connection', 'check', 'desk');
      const { id } = await cli('job', 'start', 'Look', '--dir', folder);
      await cli('connection', 'give', id, 'desk', '--position', 'assistant');
      expect(await cli('connection', 'list')).toMatchObject([
        { id: 'desk', projects: [id] },
      ]);
      await cli('connection', 'web', id, 'off');
      expect(await cli('connection', 'project', id)).toMatchObject({
        connections: [{ connection: 'desk', positions: ['assistant'] }],
        web: false,
      });
      expect(await cli('connection', 'log', id)).toEqual([]);
      await cli('connection', 'take', id, 'desk');
      await cli('project', 'cancel', id);

      // What sends waits for the user, and only what is allowed goes out
      await cli('connection', 'allow', 'desk', 'send', '--yes');
      const greeting = path.join(office.work, 'greeting');
      fs.mkdirSync(greeting);
      const job = await cli(
        ...['job', 'start', 'Greet the team', '--dir', greeting],
        ...['--connection', 'desk']
      );
      const waiting = await vi.waitFor(
        async () => {
          const all = await cli('connection', 'calls');
          expect(all).toHaveLength(2);
          return all as { id: string; arguments: { text: string } }[];
        },
        { timeout: 60_000, interval: 1000 }
      );
      expect(mcp.calls).toEqual([]);
      const saying = (text: string) =>
        waiting.find(c => c.arguments.text === text)!.id;
      await cli(
        'connection',
        'refuse',
        saying('Goodbye'),
        'Too early',
        '--yes'
      );
      // The service wants a yes of its own first
      mcp.question = {
        message: 'Greet everyone?',
        requestedSchema: { type: 'object', properties: {} },
      };
      expect(
        await cli('connection', 'approve', saying('Hello'), '--yes')
      ).toMatchObject({ state: 'asks', question: { text: 'Greet everyone?' } });
      await cli('connection', 'answer', saying('Hello'), 'yes', '--yes');
      expect(mcp.said).toEqual([{ action: 'accept', content: {} }]);
      expect(await cli('connection', 'call', saying('Hello'))).toMatchObject({
        state: 'sent',
      });
      expect(mcp.calls).toEqual([
        { name: 'send', arguments: { text: 'Hello' } },
      ]);
      expect(await cli('project', 'workers', job.id)).toMatchObject([
        { position: 'assistant' },
      ]);
      await cli('project', 'cancel', job.id);
      await cli('connection', 'remove', 'desk', '--yes');
      expect(await cli('connection', 'list')).toEqual([]);
    } finally {
      await mcp.close();
    }
  });

  it('starts signing in with Google, and tells it nothing', async () => {
    const { address } = await cli(
      ...['connection', 'add', 'gmail', '--no-wait'],
      ...['--client-id', 'e2e.apps.googleusercontent.com'],
      ...['--client-secret', 'e2e-client-secret']
    );
    expect(address).toContain('https://accounts.google.com/');
    expect(address).not.toContain('e2e-client-secret');
    // Refused by its state, so Google is never asked
    const other = 'http://127.0.0.1:9/google-sign-in?state=other&code=x';
    const finish = ['connection', 'sign-in', 'gmail', '--address', other];
    note(finish);
    const refused = await office.runCli(finish, laptop, remote);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('from another sign-in');
    const secrets = path.join(office.home, 'config', 'secrets.yaml');
    expect(fs.readFileSync(secrets, 'utf8')).toContain('e2e-client-secret');
    await cli('connection', 'forget-google', '--yes');
    expect(fs.readFileSync(secrets, 'utf8')).not.toContain('e2e-client-secret');
  });

  it('manages tokens and the audit log', async () => {
    await cli('backend', 'usage');
    const tokens = await cli<{ id: string; name: string }[]>('token', 'list');
    const extra = await cli(
      'token',
      'create',
      '--name',
      'x',
      '--scopes',
      'read'
    );
    expect(tokens.map(t => t.name)).toContain('laptop');
    await cli('token', 'revoke', extra.id);
    await cli('events', 'list', '--limit', '5');
    await cli('events', 'verify');
    await cli('events', 'export', '-o', path.join(laptop, 'audit.jsonl'));
    expect(fs.statSync(path.join(laptop, 'audit.jsonl')).size).toBeGreaterThan(
      0
    );
  });

  it('streams live over SSE and WebSocket', async () => {
    // Live commands run until they are ended
    for (const live of [
      ['office', 'watch', '--since', '0'],
      ['inbox', '--watch'],
      ['inbox', '--watch', '--notify'],
    ]) {
      note(live);
      expect(await office.firstLine(live, laptop, remote)).toBeDefined();
    }

    // The stream's other channel, over the same TLS, trusting the pinned
    // certificate as the CLI does: by its fingerprint, not an authority
    const socket = new WebSocket(
      `${url.replace('https', 'wss')}/api/v1/ws?since=0`,
      {
        headers: { authorization: `Bearer ${token}` },
        rejectUnauthorized: false,
      }
    );
    let presented: string | undefined;
    socket.once('upgrade', response => {
      presented = (response.socket as TLSSocket).getPeerCertificate()
        .fingerprint256;
    });
    const first = await new Promise<string>((resolve, reject) => {
      socket.once('message', data => resolve(String(data)));
      socket.once('error', reject);
    });
    socket.close();
    expect(presented).toBe(fingerprint);
    expect(JSON.parse(first)).toMatchObject({ seq: 1 });
  });

  it('runs the commands that remain, and has run every one', async () => {
    const completion = await office.runCli(['completion', 'bash'], laptop);
    expect(completion.code).toBe(0);
    note(['completion']);
    await local('office', 'service', 'install', '--print');
    // Of the machine they are typed on: `benchmark.e2e.ts` runs them
    note(['benchmark', 'run']);
    note(['benchmark', 'share']);
    // Only on the office's own computer: `backup.e2e.ts` runs it
    note(['backup', 'restore']);
    // The folders of the daemon's machine, from the laptop
    const { path: made, git } = await cli(
      'folder',
      'create',
      path.join(office.work, 'fresh')
    );
    expect(git).toBe(true);
    const { folders } = await cli('folder', 'list', path.dirname(made));
    expect(folders).toContainEqual({ name: 'fresh', path: made });
    // As in WSL; without Windows it can only be shown
    const shortcut = ['office', 'shortcut', '--print'];
    note(shortcut);
    const shown = await office.runCli(shortcut, office.work, {
      WSL_DISTRO_NAME: 'Ubuntu',
    });
    expect(shown.code, shown.err).toBe(0);
    await cli('context', 'use', 'local');
    await cli('context', 'remove', 'office');
    await cli(
      'context',
      'add',
      'office',
      '--url',
      url,
      '--fingerprint',
      fingerprint,
      '--token-env',
      'OFFICE_TOKEN',
      '--web',
      'https://office.example',
      '--use'
    );
    const { link } = await cli<{ link: string }>('open');
    const [page, code] = link.split('#code=');
    expect(page).toBe('https://office.example/sign-in');
    const session = await office.api().postAuthSession({ code });
    // With the rights of the laptop's token, not the daemon's own
    const mine = (await cli('token', 'list')).find(
      (t: { name: string }) => t.name === session.name
    );
    expect(mine).toMatchObject({ bootstrap: false });
    const signedIn = async () =>
      (await cli<{ id: string }[]>('session', 'list')).map(s => s.id);
    const [browser] = await signedIn();
    // Back on the same port, with the same token and fingerprint
    await office
      .api()
      .patchSettings({ server: { request_timeout_seconds: 31 } });
    await cli('office', 'restart', '--now');
    await cli('office', 'keep');
    await cli('office', 'status');
    // A restart signs nobody out
    expect(await signedIn()).toEqual([browser]);
    await cli('session', 'end', browser!);
    expect(await signedIn()).toEqual([]);
    await cli('stop');
    await local('start');
    await cli('office', 'stop');
    await local('office', 'start');
    await local('office', 'stop');

    expect(allCommands().filter(c => !ran.has(c))).toEqual([]);
  });
});

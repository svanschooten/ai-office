/** The live commands (ticket 062), against a daemon with a fake backend. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ApiClient, ApiRequestError } from '../src/api/client';
import { UnreachableError } from '../src/api/client';
import { FrameParser, StreamFrame } from '@svanschooten/ai-office-contract';
import { EXIT } from '../src/errors';
import { followEvents } from '../src/follow';
import {
  createOffice,
  OfficeApp,
} from '@svanschooten/ai-office-daemon/composition';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { LogWriter, readLog } from '@svanschooten/ai-office-core/log-files';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import { isCaseInsensitive } from '@svanschooten/ai-office-daemon/runtime/folder-case';
import { notifyUser } from '@svanschooten/ai-office-daemon/runtime/user-notices';
import { ExecutionService } from '@svanschooten/ai-office-daemon/runtime/execution/service';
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

const jsonLines = (text: string) =>
  text
    .trim()
    .split('\n')
    .map(line => JSON.parse(line) as any);

describe('watching and talking to the office', () => {
  let home: string;
  let root: string;
  let backend: FakeBackend;
  let app: OfficeApp;
  let projectId: string;
  let database: OfficeDatabase;

  const workers = () => Array.from(app.office.getActiveWorkers().values());

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-live-'));
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-site-'));
    officeFrom08(home);
    const config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    config.server.workspaceRoots = [root];
    backend = await fakeBackend();
    backend.reply = request => {
      if (request.messages.includes('Available positions you can use')) {
        return { text: JSON.stringify(ANALYSIS) };
      }
      return request.messages.includes('Which database?')
        ? { text: 'SQLite, as the notes say.' }
        : { text: 'noted' };
    };
    database = new OfficeDatabase(':memory:');
    app = createOffice(config, {
      database,
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
      models: backend.models,
    });
    await app.start();
    ({ projectId } = await app.ceo.projects.submitProject({
      description: 'A site',
      rootDirectory: root,
    }));
    await eventually(() =>
      expect(app.office.getProject(projectId)?.status).toBe('proposed')
    );
    await app.ceo.proposals.approveTeamProposal(projectId, {});
  });

  afterEach(async () => {
    await app.stop();
    await backend.close();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** Run until `ready` is satisfied with the output, then interrupt. */
  const watch = async (
    args: string[],
    ready: (out: string) => boolean,
    started: () => unknown = () => undefined
  ) => {
    const stop = new AbortController();
    let out = '';
    const running = runCli(args, {
      home,
      cwd: root,
      interrupted: stop.signal,
      onOutput: text => {
        out = text;
        if (ready(text)) stop.abort();
      },
    });
    await started();
    const result = await running;
    expect({ code: result.code, out }).toMatchObject({ code: EXIT.ok });
    return result;
  };

  it('chats with a worker: a question gets its answer', async () => {
    const [, coder] = workers().map(w => w.getConfig());
    const result = await runCli(['worker', 'chat', coder!.name, '--json'], {
      home,
      lines: async function* () {
        yield '/task';
        yield 'Which database?';
      },
    });

    expect(result.code).toBe(EXIT.ok);
    const said = jsonLines(result.out);
    expect(said.map(s => s.type)).toEqual(
      expect.arrayContaining(['tasks', 'sent', 'state', 'reply'])
    );
    const sent = said.find(s => s.type === 'sent');
    expect(said.find(s => s.type === 'reply').message).toMatchObject({
      from: `worker:${coder!.id}`,
      to: 'user',
      replyTo: sent.id,
      markdown: 'SQLite, as the notes say.',
    });
  });

  it('leaves a chat on Ctrl+C without waiting for answers', async () => {
    const coder = workers()[1]!.getConfig();
    const answer = backend.reply;
    let release = () => {};
    backend.reply = request =>
      request.messages.includes('Take your time')
        ? new Promise(resolve => {
            release = () => resolve({ text: 'late' });
          })
        : answer(request);
    try {
      const result = await runCli(['worker', 'chat', coder.name], {
        home,
        lines: async function* () {
          yield 'Take your time';
        },
        linesInterrupted: true,
      });
      expect(result.code).toBe(EXIT.ok);
    } finally {
      release();
    }
  });

  it('leaves a chat on /quit and knows no other command', async () => {
    const coder = workers()[1]!.getConfig();
    const result = await runCli(['worker', 'chat', coder.name], {
      home,
      lines: async function* () {
        yield '/nope';
        yield '/quit';
        yield 'never sent';
      },
    });
    expect(result.code).toBe(EXIT.ok);
    expect(result.err).toContain('/task, /quit');
    expect(backend.requests.some(r => r.messages.includes('never sent'))).toBe(
      false
    );
    expect((await runCli(['worker', 'chat', 'nobody'], { home })).code).toBe(
      EXIT.usage
    );
  });

  it('prints one event per line, from where it was asked to', async () => {
    const result = await watch(
      [
        'office',
        'watch',
        '--json',
        '--since',
        '0',
        '--types',
        'project.*',
        '--project',
        projectId,
      ],
      out => out.includes('"project.paused"'),
      () => app.ceo.projects.pauseProject(projectId)
    );
    const events = jsonLines(result.out);
    expect(events[0].type).toBe('project.created');
    expect(events.every(e => e.type.startsWith('project.'))).toBe(true);
    expect(events.map(e => e.seq)).toEqual(
      events.map(e => e.seq).sort((a, b) => a - b)
    );
  });

  it('shows the board again when it changes', async () => {
    const lead = workers()[0]!.getConfig();
    let created = false;
    const result = await watch(
      ['board', 'show', '--watch', '--json'],
      out => out.includes('"T1"'),
      async () => {
        if (created) return;
        created = true;
        await app.ceo.board.create(
          { workerId: lead.id, projectId },
          { title: 'Page', description: 'd', definitionOfDone: 'works' }
        );
      }
    );
    expect(jsonLines(result.out).at(-1).tasks).toHaveLength(1);
  });

  it('shows new inbox items as they arrive, each once', async () => {
    const add = async (id: string) => {
      await app.office.getDatabase().staffRequests.add({
        id,
        projectId,
        positionId: 'writer',
        count: 1,
        reason: 'docs',
        requestedBy: 'ceo',
        lead: false,
      });
      await app.office.lifecycle.project(
        app.office.getProject(projectId)!,
        'pause',
        'user'
      );
    };
    const result = await watch(
      ['inbox', '--watch', '--json'],
      out => out.includes('staff-new'),
      () => add('staff-new')
    );
    const ids = jsonLines(result.out).map(i => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('tells of what is new, and not of what waited already', async () => {
    const notice = (kind: 'budgets' | 'problems', text: string) =>
      notifyUser(database.messages, {
        subject: 'S',
        markdown: 'SECRET',
        notify: { kind, text },
      });
    await notice('problems', 'Old');
    const stop = new AbortController();
    let written = '';
    let sent = false;
    const { code, out } = await runCli(
      ['inbox', '--watch', '--notify', '--json'],
      {
        home,
        cwd: root,
        env: { SSH_CONNECTION: 'here' },
        interrupted: stop.signal,
        control: sequence => {
          written += sequence;
          // The first look is over once the title is set
          if (!sent) {
            sent = true;
            void notice('budgets', 'New')
              .then(() => notice('problems', 'Newer'))
              .catch(() => stop.abort());
          }
          if (written.includes('777;')) stop.abort();
        },
      }
    );
    expect(code).toBe(EXIT.ok);
    expect(written).toContain('777;notify;AI.Office;New, and 1 more');
    expect(written.split('777;')).toHaveLength(2);
    expect(written).not.toContain('Old');
    expect(out).not.toContain('777;');
    // The title is given back
    expect(written.endsWith('\u001b[23;0t')).toBe(true);
  });

  it('counts what waits on none, and does not tell it when switched on', async () => {
    const notice = (text: string) =>
      notifyUser(database.messages, {
        subject: 'S',
        markdown: 'M',
        notify: { kind: 'other', text },
      });
    await notice('Old');
    await notice('Older');
    // And on a Mac the warning about its disk
    const waiting = isCaseInsensitive(root) === true ? 3 : 2;
    const stop = new AbortController();
    let written = '';
    const steps: [string, () => Promise<unknown>][] = [
      // Counted while on none, and not news once switched on
      [
        `]0;(${waiting}) AI.Office`,
        () => runCli(['notifications', 'on', 'other'], { home }),
      ],
      [`]0;(${waiting}) AI.Office`, () => notice('New')],
      ['777;', () => Promise.resolve(stop.abort())],
    ];
    const { code } = await runCli(['inbox', '--watch', '--notify'], {
      home,
      cwd: root,
      env: { SSH_CONNECTION: 'here' },
      interrupted: stop.signal,
      control: sequence => {
        written += sequence;
        if (steps.length === 0 || !written.includes(steps[0]![0])) return;
        const [, next] = steps.shift()!;
        void next().catch(() => stop.abort());
      },
    });
    expect(code).toBe(EXIT.ok);
    expect(steps).toEqual([]);
    expect(written.split('777;').slice(1)).toEqual([
      expect.stringContaining('notify;AI.Office;New\u001b'),
    ]);
  });

  it('chooses how to be told of each kind, and shows it', async () => {
    const run = (...args: string[]) =>
      runCli(['notifications', ...args, '--json'], { home });
    const shown = async () => JSON.parse((await run('show')).out);
    const before = await shown();
    expect(before.choices).toMatchObject({ budgets: 'popup', other: 'none' });
    expect((await run('set', 'budgets', 'sound')).code).toBe(EXIT.ok);
    expect((await run('off', 'answers')).code).toBe(EXIT.ok);
    const on = await runCli(['notifications', 'on', 'other'], { home });
    expect(on.out).toContain('on: popup and sound');
    const after = await shown();
    expect(after.choices).toEqual({
      ...before.choices,
      budgets: 'sound',
      answers: 'none',
      other: 'all',
    });
    // What a client from before 0.9.0 reads
    expect(after.kinds).toEqual({
      ...before.kinds,
      answers: false,
      other: true,
    });
    expect((await run('set', 'all', 'none')).code).toBe(EXIT.ok);
    expect(new Set(Object.values((await shown()).choices))).toEqual(
      new Set(['none'])
    );
  });

  it('says what to use for a way that is gone', async () => {
    const run = (...args: string[]) =>
      runCli(['notifications', ...args], { home });
    for (const [args, says] of [
      [['on', 'sound'], 'set <kind|all> sound'],
      [['off', 'popup'], 'set <kind|all> popup'],
      [['off', 'title'], 'always on'],
      [['on', 'smoke'], 'smoke'],
      [['set', 'budgets', 'loud'], 'all, popup, sound, none'],
    ] as const) {
      const refused = await run(...args);
      expect(refused.code).toBe(EXIT.usage);
      expect(refused.err).toContain(says);
    }
  });

  it('tries a kind in the way it has', async () => {
    let written = '';
    const env = { SSH_CONNECTION: 'here' };
    const run = (...args: string[]) =>
      runCli(['notifications', ...args], {
        home,
        env,
        control: sequence => (written += sequence),
      });
    await run('set', 'questions', 'sound');
    expect((await run('test', 'questions')).code).toBe(EXIT.ok);
    expect(written).toBe('\u0007');
    written = '';
    await run('set', 'questions', 'popup');
    await run('test', 'questions');
    expect(written).toContain('Test: Kai has a question about Website');
    expect(written).not.toContain('\u0007');
    written = '';
    await run('set', 'questions', 'none');
    const none = await run('test', 'questions');
    expect(none.out).toContain('is on none');
    expect(written).toBe('');
    const nowhere = await runCli(['notifications', 'test'], { home, env });
    expect(nowhere.code).toBe(EXIT.usage);
    expect(nowhere.out).toContain('there is no terminal here');
  });

  it('tells each new one in the way of its kind', async () => {
    const notice = (kind: 'budgets' | 'problems', text: string) =>
      notifyUser(database.messages, {
        subject: 'S',
        markdown: 'M',
        notify: { kind, text },
      });
    const run = (...args: string[]) =>
      runCli(['notifications', ...args], { home });
    await run('set', 'budgets', 'sound');
    await run('set', 'problems', 'popup');
    const stop = new AbortController();
    let written = '';
    let sent = false;
    await runCli(['inbox', '--watch', '--notify'], {
      home,
      cwd: root,
      env: { SSH_CONNECTION: 'here' },
      interrupted: stop.signal,
      control: sequence => {
        written += sequence;
        if (!sent) {
          sent = true;
          void notice('budgets', 'Spent')
            .then(() => notice('problems', 'Stuck'))
            .catch(() => stop.abort());
        }
        if (sequence === '\u0007') stop.abort();
      },
    });
    // The popup leaves out what is told by a sound alone
    expect(written).toContain('777;notify;AI.Office;Stuck\u001b');
    expect(written).not.toContain('Spent');
  });

  it("reads the daemon's log, and the file when it is down", async () => {
    // Besides what this test's office logs to the console
    const writer = new LogWriter(path.join(home, 'log'), 30);
    writer.write('one');
    writer.write('{"level":"info","message":"two"}');
    writer.close();
    const read = await runCli(['office', 'logs', '-n', '2'], { home });
    expect(read.out).toBe('one\n{"level":"info","message":"two"}\n');
    const json = await runCli(['office', 'logs', '--json'], { home });
    expect(jsonLines(json.out)).toEqual([
      { msg: 'one' },
      { level: 'info', message: 'two' },
    ]);

    await app.stop();
    const down = await runCli(['office', 'logs', '-n', '1'], { home });
    expect(down).toMatchObject({
      code: EXIT.ok,
      out: '{"level":"info","message":"two"}\n',
    });
  });
});

describe('following the stream', () => {
  type Attempt = StreamFrame[] | Error;
  const client = (attempts: Attempt[], asked: (number | undefined)[]) =>
    ({
      async *stream(query: { since?: number }) {
        asked.push(query.since);
        const next = attempts.shift() ?? new ApiRequestError('gone', 401);
        if (next instanceof Error) throw next;
        yield* next;
      },
    }) as unknown as ApiClient;
  const frame = (id: number) => ({ id, data: JSON.stringify({ seq: id }) });

  it('resumes after the last event, whatever cut it off', async () => {
    const asked: (number | undefined)[] = [];
    const seen: number[] = [];
    const notices: string[] = [];
    const following = followEvents(
      client(
        [[{ id: 4 }, frame(5)], new UnreachableError('refused'), [frame(6)]],
        asked
      ),
      {},
      event => void seen.push(event.seq),
      {
        signal: new AbortController().signal,
        onNotice: text => notices.push(text),
        retryMs: 1,
      }
    );
    // A refusal that trying again can't change ends it
    await expect(following).rejects.toThrow('gone');
    expect(seen).toEqual([5, 6]);
    expect(asked).toEqual([undefined, 5, 5, 6]);
    expect(notices).toContain('Reconnected.');
  });

  it('starts over when the log did', async () => {
    const asked: (number | undefined)[] = [];
    await expect(
      followEvents(
        client([[frame(9)], new ApiRequestError('ends at 2', 409)], asked),
        {},
        () => {},
        { signal: new AbortController().signal, retryMs: 1 }
      )
    ).rejects.toThrow('gone');
    expect(asked).toEqual([undefined, 9, undefined]);
  });

  it('skips an event that is not JSON instead of asking for it again', async () => {
    const asked: (number | undefined)[] = [];
    const seen: number[] = [];
    const notices: string[] = [];
    await expect(
      followEvents(
        client([[{ id: 7, data: '{not json' }, frame(8)]], asked),
        {},
        event => void seen.push(event.seq),
        {
          signal: new AbortController().signal,
          onNotice: text => notices.push(text),
          retryMs: 1,
        }
      )
    ).rejects.toThrow('gone');
    expect(seen).toEqual([8]);
    expect(asked).toEqual([undefined, 8]);
    expect(notices).toContain('Skipped event 7: it is not JSON');
  });

  it('fails when it can not connect at all', async () => {
    await expect(
      followEvents(
        client([new UnreachableError('refused')], []),
        {},
        () => {},
        { signal: new AbortController().signal }
      )
    ).rejects.toThrow('refused');
  });

  it('cuts frames out of text arriving in pieces', () => {
    const parser = new FrameParser();
    expect(parser.push('retry: 3000\nid: 2\n\n: pi')).toEqual([{ id: 2 }]);
    expect(parser.push('ng\n\nid: 3\r\ndata: {"a"')).toEqual([]);
    expect(parser.push(':1}\r\n\r\n')).toEqual([{ id: 3, data: '{"a":1}' }]);
  });
});

describe('log files', () => {
  let dir: string;
  let now: number;
  let writer: LogWriter;
  const file = (day: string) => path.join(dir, `office-${day}.log`);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-log-'));
    now = Date.parse('2026-03-01T12:00:00Z');
    writer = new LogWriter(dir, 2, () => now);
  });
  afterEach(() => {
    writer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('starts a file each day and keeps the days of the retention', () => {
    for (const line of ['a', 'b', 'c']) {
      writer.write(line);
      now += 86_400_000;
    }
    expect(fs.readdirSync(dir).sort()).toEqual([
      'office-2026-03-02.log',
      'office-2026-03-03.log',
    ]);
    expect(fs.statSync(file('2026-03-03')).mode & 0o777).toBe(0o600);
  });

  it('removes what a shorter retention no longer keeps', () => {
    writer.write('a');
    now += 86_400_000;
    writer.write('b');
    writer.retain(1);
    expect(fs.readdirSync(dir)).toEqual(['office-2026-03-02.log']);
  });

  it('reads the last lines across days, then only what is new', () => {
    expect(readLog(dir, { lines: 5 })).toEqual({ lines: [], cursor: '0' });
    writer.write('a');
    writer.write('b');
    now += 86_400_000;
    writer.write('c');
    fs.appendFileSync(file('2026-03-02'), 'half');
    const first = readLog(dir, { lines: 2 });
    expect(first.lines).toEqual(['b', 'c']);

    fs.appendFileSync(file('2026-03-02'), ' done\n');
    now += 86_400_000;
    writer.write('d');
    writer.write('e');
    const next = readLog(dir, { lines: 2, after: first.cursor });
    expect(next.lines).toEqual(['half done', 'd']);
    expect(readLog(dir, { lines: 2, after: next.cursor }).lines).toEqual(['e']);
  });

  it('reads everything after the start, or after a file that is gone', () => {
    writer.write('a');
    expect(readLog(dir, { lines: 9, after: '0' }).lines).toEqual(['a']);
    expect(readLog(dir, { lines: 9, after: '2026-01-01:50' }).lines).toEqual([
      'a',
    ]);
  });

  it('starts again on a file that got shorter', () => {
    writer.write('new');
    expect(readLog(dir, { lines: 9, after: '2026-03-01:500' }).lines).toEqual([
      'new',
    ]);
  });
});

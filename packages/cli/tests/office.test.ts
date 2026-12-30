/** `office restart`, `keep`, `status`, `start` and `logs --follow`. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EXIT } from '../src/errors';
import { runCli } from '../../../tests/helpers/cli';
import { StubAnswer, StubApi, stubApi } from '../../../tests/helpers/stub-api';

/** The program `start` runs, in place of the daemon. */
let entry = '';
vi.mock('../src/daemon-entry', () => ({ daemonEntry: () => entry }));

let home: string;
let api: StubApi;
let answers: Record<string, StubAnswer | (() => StubAnswer)>;

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-office-'));
  answers = {};
  api = await stubApi(route => {
    const said = answers[route];
    if (said === undefined) {
      return {
        status: 404,
        body: { error: { code: 'not_found', message: `No ${route}` } },
      };
    }
    return typeof said === 'function' ? said() : said;
  });
});

afterEach(async () => {
  await api.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const cli = (...args: string[]) => runCli(args, { home, env: api.env });

describe('office restart', () => {
  /** The event log, to which asking for a restart adds `ended`. */
  const restarting = (ended?: { type: string; data?: object }) => {
    let items: object[] = [{ seq: 7, type: 'office.started' }];
    answers['GET /events'] = () => ({ body: { items } });
    answers['POST /office/restart'] = () => {
      items = ended === undefined ? [] : [{ seq: 8, ...ended }];
      return { status: 202, body: { message: 'Restarting', when: 'quiet' } };
    };
  };

  it('waits until the office is back, also while it does not answer', async () => {
    restarting({ type: 'office.restarted', data: {} });
    const listed = answers['GET /events'] as () => StubAnswer;
    let reads = 0;
    // The first after asking falls in the moment the daemon is closed
    answers['GET /events'] = () => (++reads === 2 ? 'drop' : listed());

    const back = await cli('office', 'restart');

    expect({ code: back.code, err: back.err }).toEqual({
      code: EXIT.ok,
      err: '',
    });
    expect(back.out).toContain('once no turn runs');
    expect(back.out).toContain('Office restarted.');
    expect(back.out).not.toContain('on trial');
    expect(api.asked).toContain('POST /office/restart {"when":"quiet"}');
    expect(reads).toBe(3);
  });

  it('tells of server settings on trial', async () => {
    const until = '2026-12-25T20:02:00.000Z';
    restarting({ type: 'office.restarted', data: { trial_until: until } });
    const text = await cli('office', 'restart', '--now');
    expect(text.out).toContain('Restarting the office now');
    expect(text.out).toContain('ai-office office keep');
    expect(api.asked).toContain('POST /office/restart {"when":"now"}');

    restarting({ type: 'office.restarted', data: { trial_until: until } });
    const json = await cli('office', 'restart', '--json');
    expect(JSON.parse(json.out)).toEqual({
      state: 'restarted',
      trialUntil: until,
    });
  });

  it.each([
    [
      'went back to its previous settings',
      {
        type: 'office.restarted',
        data: { refused: ['server', 'web'], error: 'port in use' },
      },
      /previous settings.*server, web \(port in use\)/,
    ],
    [
      'could not load the saved settings',
      {
        type: 'office.restart_cancelled',
        data: { reason: 'invalid_settings', error: 'bad port' },
      },
      /don't load \(bad port\)/,
    ],
    [
      'was told not to after all',
      { type: 'office.restart_cancelled', data: { reason: 'asked' } },
      /called off; the office goes on as it was/,
    ],
  ])('fails when the office %s', async (_what, ended, message) => {
    restarting(ended);
    const failed = await cli('office', 'restart');
    expect(failed.code).toBe(EXIT.usage);
    expect(failed.err).toMatch(message);
  });

  it('gives up waiting, not the restart', async () => {
    restarting();
    const late = await cli('office', 'restart', '--timeout', '0.4');
    expect(late.code).toBe(EXIT.usage);
    expect(late.err).toContain('has not restarted within 0.4s; it still will');
  });

  it('returns at once with --no-wait', async () => {
    restarting();
    const asked = await cli('office', 'restart', '--no-wait', '--json');
    expect(JSON.parse(asked.out)).toEqual({ state: 'restarting' });
    expect(api.asked).toEqual(['POST /office/restart {"when":"quiet"}']);
  });

  it('calls a restart off, and takes no --now with it', async () => {
    answers['DELETE /office/restart'] = { body: { message: 'Called off' } };
    const off = await cli('office', 'restart', '--cancel');
    expect(off.out).toContain('gives out turns again');
    const both = await cli('office', 'restart', '--cancel', '--now');
    expect(both.code).toBe(EXIT.usage);
    expect(both.err).toContain('not both');
    expect(api.asked).toEqual(['DELETE /office/restart']);
  });

  it.each(['0', '-1', 'soon'])('takes no timeout of %s', async timeout => {
    const wrong = await cli('office', 'restart', '--timeout', timeout);
    expect(wrong.code).not.toBe(EXIT.ok);
    expect(wrong.err).toContain('positive number of seconds');
    expect(api.asked).toEqual([]);
  });
});

describe('office keep', () => {
  it('keeps the new server settings, or goes back', async () => {
    answers['POST /settings/server/keep'] = { body: { message: 'Kept' } };
    answers['POST /settings/server/undo'] = { body: { message: 'Undone' } };
    expect((await cli('office', 'keep')).out).toContain('settings stay');
    expect((await cli('office', 'keep', '--undo')).out).toContain(
      'previous server settings'
    );
    expect(api.asked).toEqual([
      'POST /settings/server/keep',
      'POST /settings/server/undo',
    ]);
  });
});

describe('office status', () => {
  it('shows turns that stand still, unusable backends and the queue', async () => {
    answers['GET /health'] = { body: { status: 'ok' } };
    answers['GET /office/status'] = {
      body: {
        scheduler: {
          running: [{}, {}, {}],
          standing: [{}],
          waiting: [{}, {}],
          faults: [{ backend: 'claude', failure: { reason: 'auth' } }],
          unreachable: [
            {
              backend: 'lmstudio',
              since: '2026-12-30T10:00:00.000Z',
              error: 'connect ECONNREFUSED',
            },
          ],
          queuedProjects: ['p-2'],
        },
        sandboxes: {
          running: 1,
          waiting: 2,
          maxSandboxes: 8,
          freeMemoryMb: 900,
          neededMemoryMb: 1024,
          lacks: 'memory',
        },
      },
    };
    const { code, out } = await cli('status');
    expect(code).toBe(EXIT.ok);
    expect(out).toContain(
      'Turns running: 2, waiting for capacity: 2, waiting part way for a sandbox or a slot: 1'
    );
    expect(out).toContain(
      'Sandboxes running: 1 of 8, waiting for room on this PC: 2 (900 MB of memory is free, 1024 MB is needed)'
    );
    expect(out).toContain("Backend claude can't be used (auth)");
    expect(out).toContain('ai-office backend resume claude');
    expect(out).toMatch(
      /Waiting for backend lmstudio, which can't be reached since .*2026.* \(connect ECONNREFUSED\)/
    );
    expect(out).toContain('Queued for a team slot: p-2');
  });

  it('answers with less when the token is refused', async () => {
    answers['GET /health'] = { body: { status: 'ok' } };
    answers['GET /office/status'] = {
      status: 401,
      body: { error: { code: 'unauthorized', message: 'No such token' } },
    };
    const { code, out } = await cli('status');
    expect(code).toBe(EXIT.ok);
    expect(out).toBe('Daemon is running and responsive.\n');
  });
});

describe('project resume --all', () => {
  const project = (id: string, pauseReason?: string, status = 'paused') => ({
    id,
    name: `Name ${id}`,
    status,
    ...(pauseReason === undefined ? {} : { pauseReason }),
  });
  const resumed = () =>
    api.asked.filter(a => a.startsWith('POST')).map(a => a.split('/')[2]);

  it('resumes only what a stop of the office paused, and says why the rest stays', async () => {
    answers['GET /projects'] = {
      body: {
        items: [
          project('a', 'recovered_after_crash'),
          project('b', 'recovered_after_crash'),
          project('c', 'recovered_after_crash'),
          project('mine'),
          project('poor', 'budget'),
          project('old', 'restored'),
          project('busy', undefined, 'executing'),
        ],
      },
    };
    answers['POST /projects/a/resume'] = { body: {} };
    answers['POST /projects/b/resume'] = {
      status: 409,
      body: { error: { code: 'conflict', message: 'Over its budget' } },
    };
    answers['POST /projects/c/resume'] = { body: {} };

    const refused = await cli('project', 'resume', '--all', '--json');
    expect(refused.err).toContain('Pass --yes to resume 3 projects');
    expect(resumed()).toEqual([]);

    const { code, out } = await cli('project', 'resume', '--all', '--yes');
    expect(resumed()).toEqual(['a', 'b', 'c']);
    expect(code).toBe(EXIT.conflict);
    expect(out).toContain('Resumed: Name a (a).');
    expect(out).toContain('Not resumed: Name b (b): Over its budget');
    expect(out).toContain('Resumed: Name c (c).');
    expect(out).toContain('Name mine (mine), as you paused it.');
    expect(out).toContain('Name poor (poor), as its budget ran out.');
    expect(out).toContain('(old), as the office was restored from a backup.');
    expect(out).not.toContain('busy');
  });

  it('asks nothing when there is nothing to resume, and takes no project', async () => {
    answers['GET /projects'] = {
      body: { items: [project('mine')] },
    };
    const { code, out } = await cli('project', 'resume', '--all');
    expect(code).toBe(EXIT.ok);
    expect(out).toContain('No project was paused by a stop or crash');
    expect((await cli('project', 'resume', 'mine', '--all')).err).toContain(
      'Give either a project or --all'
    );
    expect(resumed()).toEqual([]);
  });
});

describe('office start', () => {
  const program = (code: string) => {
    entry = path.join(home, 'daemon.js');
    fs.writeFileSync(entry, code);
  };

  it.each([
    [0, EXIT.ok],
    [3, EXIT.usage],
  ])('in the foreground, ends as the daemon does: %i', async (code, exit) => {
    program(`process.exit(${code})`);
    const run = await cli('start', '--foreground', '--json');
    expect(run.code).toBe(exit);
    expect(JSON.parse(run.out)).toEqual({ state: 'exited', code });
  });

  it('says so when the daemon does not answer in time', async () => {
    program('console.log("still thinking"); setTimeout(() => {}, 8000);');
    const slow = await cli('start', '--timeout', '3');
    expect(slow.code).toBe(EXIT.unreachable);
    expect(slow.err).toContain('did not answer within 3s (it still runs)');
    expect(slow.err).toContain('still thinking');
  });

  it('shows the whole message of a daemon that failed in the background', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    program(
      `console.error(${JSON.stringify(lines.join('\n'))}); process.exit(1);`
    );
    const failed = await cli('start', '--timeout', '10');
    expect(failed.code).toBe(EXIT.usage);
    expect(failed.err).toContain('line 1\n');
    expect(failed.err).toContain('line 30');
  });
});

describe('office logs', () => {
  const lines = (cursor: string, ...found: string[]): StubAnswer => ({
    body: { lines: found, cursor },
  });

  it('follows the log, past a daemon that is away for a moment', async () => {
    const reads: StubAnswer[] = [
      lines('2026-12-25:4', 'one'),
      'drop',
      lines('2026-12-25:8', 'two'),
    ];
    const cursors: (string | null)[] = [];
    const away = await stubApi((_route, query) => {
      cursors.push(query.get('after'));
      return reads.shift() ?? lines('2026-12-25:8');
    });
    const stop = new AbortController();
    try {
      const followed = await runCli(['office', 'logs', '--follow'], {
        home,
        // Not a loopback name, so to the CLI it is another machine, whose log
        // file it can't read instead
        env: {
          ...away.env,
          AI_OFFICE_URL: away.env.AI_OFFICE_URL!.replace(
            '127.0.0.1',
            '0.0.0.0'
          ),
        },
        interrupted: stop.signal,
        onOutput: out => {
          if (out.includes('two')) stop.abort();
        },
      });
      expect(followed).toMatchObject({ code: EXIT.ok, out: 'one\ntwo\n' });
      expect(followed.err).toContain('0.0.0.0');
      expect(cursors).toEqual([null, '2026-12-25:4', '2026-12-25:4']);
    } finally {
      await away.close();
    }
  });

  it('ends following when the daemon refuses', async () => {
    let first = true;
    answers['GET /office/logs'] = () => {
      if (first) {
        first = false;
        return lines('0', 'one');
      }
      return {
        status: 403,
        body: { error: { code: 'forbidden', message: 'Not allowed' } },
      };
    };
    const refused = await cli('office', 'logs', '-f');
    expect(refused).toMatchObject({ code: EXIT.notAllowed, out: 'one\n' });
    expect(refused.err).toContain('Not allowed');
  });

  it.each(['0', '1001', '1.5', 'all'])('takes no %s lines', async count => {
    const wrong = await cli('office', 'logs', '-n', count);
    expect(wrong.err).toContain('must be between 1 and 1000');
    expect(api.asked).toEqual([]);
  });
});

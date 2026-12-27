/** What agents write can't drive the user's terminal. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import chalk from 'chalk';
import {
  escapeJson,
  terminalSafe,
} from '@svanschooten/ai-office-core/terminal';
import { table } from '../src/format';
import { runCli } from '../../../tests/helpers/cli';

/** Clear the screen, set the clipboard, overwrite a line, C1 and reordering. */
const EVIL = 'a\u001b[2Jb\u001b]52;c;eA==\u0007c\rd\u009b2Je\u202ef';
const SHOWN = 'a?[2Jb?]52;c;eA==?c?d?2Je?f';
/** Every character that may not reach a terminal, newlines and tabs aside. */
const DRIVES = /(?![\n\t])[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;

describe('terminalSafe', () => {
  it('replaces what drives a terminal', () => {
    expect(terminalSafe(EVIL)).toBe(SHOWN);
    expect(terminalSafe('\u001b[8mhidden\u001b[2K')).toBe('?[8mhidden?[2K');
  });

  it('lets no black or white through, which would hide text', () => {
    expect(terminalSafe('a\u001b[30mb\u001b[37mc')).toBe('a?[30mb?[37mc');
  });

  it('ends a colour or style left open', () => {
    expect(terminalSafe('\u001b[31mred')).toBe('\u001b[31mred\u001b[39m');
    expect(terminalSafe('\u001b[2m\u001b[90mfaint')).toBe(
      '\u001b[2m\u001b[90mfaint\u001b[39m\u001b[22m'
    );
  });

  it('keeps a cell of a table on its row', () => {
    expect(table([{ From: 'Ada\ni9  user' }])).toEqual([
      'From',
      'Ada i9  user',
    ]);
  });

  it('keeps newlines, tabs and joined emoji', () => {
    const text = 'one\n\ttwo 👩‍💻';
    expect(terminalSafe(text)).toBe(text);
    expect(terminalSafe('one\r\ntwo')).toBe('one\ntwo');
  });

  it('keeps the colours of the CLI', () => {
    const level = chalk.level;
    chalk.level = 1;
    try {
      const styles = [
        chalk.blue,
        chalk.bold,
        chalk.cyan,
        chalk.dim,
        chalk.gray,
        chalk.green,
        chalk.magenta,
        chalk.red,
        chalk.yellow,
      ];
      for (const style of styles) {
        const text = style('two\nlines');
        expect(text).toContain('\u001b[');
        expect(terminalSafe(text)).toBe(text);
      }
    } finally {
      chalk.level = level;
    }
  });

  it('escapes in JSON what JSON.stringify leaves', () => {
    const json = escapeJson(JSON.stringify({ text: EVIL }));
    expect(json).not.toMatch(DRIVES);
    expect(JSON.parse(json)).toEqual({ text: EVIL });
  });
});

describe('the CLI', () => {
  let home: string;
  let server: http.Server;
  let env: NodeJS.ProcessEnv;

  const item = {
    id: 'i1',
    senderId: 'worker:w1',
    senderName: EVIL,
    text: EVIL,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const answers: Record<string, unknown> = {
    'GET /api/v1/inbox': { items: [item] },
    'GET /api/v1/inbox/i1': item,
    'GET /api/v1/workers/w1/history': {
      worker: { id: 'w1', name: 'Ada', position: 'coder', status: 'idle' },
      items: [
        {
          threadId: 't',
          role: 'assistant',
          content: EVIL,
          createdAt: item.createdAt,
        },
      ],
    },
    'GET /api/v1/events/log': { items: [{ seq: 1, data: EVIL }] },
    'GET /api/v1/tokens': { items: [{ id: 't1', name: EVIL, scopes: [] }] },
    'POST /api/v1/tokens': { id: 't1', name: EVIL, token: 'secret' },
    'GET /api/v1/office/logs': { lines: [EVIL], cursor: 'x' },
  };

  beforeAll(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-terminal-'));
    server = http.createServer((req, res) => {
      const found = answers[`${req.method} ${req.url!.split('?')[0]}`];
      res.writeHead(found === undefined ? 404 : 200);
      res.end(JSON.stringify(found ?? { error: { code: 'x', message: EVIL } }));
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as { port: number };
    env = { AI_OFFICE_PORT: String(port), AI_OFFICE_TOKEN: 'token' };
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    fs.rmSync(home, { recursive: true, force: true });
  });

  const cli = (args: string[], options: { interactive?: boolean } = {}) =>
    runCli(args, { home, env, ...options });

  it.each([
    ['a result', ['inbox', 'show', 'i1']],
    ['a streamed line', ['office', 'logs']],
    ['a table', ['inbox']],
    ['an error', ['inbox', 'show', 'gone']],
    ['a notice', ['token', 'create', '--name', 'n', '--scopes', 'read']],
    ['a file on a terminal', ['worker', 'export', 'w1']],
    ['events on a terminal', ['events', 'export', '-f', 'yaml']],
  ])('keeps %s from driving the terminal', async (_, args) => {
    const { out, err } = await cli(args, { interactive: true });
    expect(out + err).not.toMatch(DRIVES);
    expect(out + err).not.toBe('');
  });

  it('keeps a question from driving the terminal', async () => {
    const asked: string[] = [];
    await runCli(['token', 'revoke', 't1'], {
      home,
      env,
      ask: async question => {
        asked.push(question);
        return false;
      },
    });
    expect(asked.join()).toContain(SHOWN);
    expect(asked.join()).not.toMatch(DRIVES);
  });

  it.each([
    [['inbox', 'show', 'i1', '--json']],
    [['office', 'logs', '--json']],
    [['inbox', 'show', 'gone', '--json']],
  ])('escapes what %j prints', async args => {
    const { out, err } = await cli(args);
    expect(out + err).not.toMatch(DRIVES);
    expect(JSON.stringify(JSON.parse(out + err))).toContain('\\u001b[2J');
  });

  it('writes a file as it is when piped', async () => {
    const { out } = await cli(['worker', 'export', 'w1']);
    expect(out).toContain(EVIL);
  });
});

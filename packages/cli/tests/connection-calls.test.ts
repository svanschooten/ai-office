import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EXIT } from '../src/errors';
import { runCli } from '../../../tests/helpers/cli';
import { StubApi, stubApi } from '../../../tests/helpers/stub-api';

const CALL = {
  id: 'call-1',
  projectId: 'p1',
  projectName: 'Shop',
  workerId: 'w1',
  workerName: 'Kai',
  connection: 'github',
  url: 'https://api.githubcopilot.com/mcp/',
  tool: 'issue_write',
  version: 'v1',
  arguments: { body: 'Hello\u202e there', labels: ['bug'] },
  state: 'waiting',
  createdAt: '2026-12-30T10:00:00.000Z',
  updatedAt: '2026-12-30T10:00:00.000Z',
};
const ASKS = {
  state: 'asks',
  question: {
    id: 'q1',
    text: 'Add it\u202e?\nIt can be undone.',
    fields: [
      { name: 'guests', label: 'Guests', kind: 'number', required: true },
      { name: 'mail', label: 'Mail them', kind: 'yes-no', required: false },
    ],
    until: '2026-12-30T10:10:00.000Z',
  },
};
const tool = (name: string, more: object = {}) => ({
  name,
  description: `Does ${name}`,
  inputSchema: { type: 'object', properties: {} },
  claim: 'changes',
  version: 'v1',
  state: 'on',
  ask: true,
  ...more,
});
const CONNECTION = {
  id: 'github',
  url: 'https://api.githubcopilot.com/mcp/',
  local: false,
  keySource: 'secret',
  checkedAt: CALL.createdAt,
  createdAt: CALL.createdAt,
  projects: [],
  tools: [
    tool('issue_write'),
    tool('issue_read', { claim: 'reads', ask: false }),
  ],
};

describe('connection calls in the CLI', () => {
  let home: string;
  let api: StubApi;
  let waiting: object[];
  let state: string;
  let asks: boolean;

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-calls-'));
    waiting = [CALL];
    state = 'waiting';
    asks = false;
    api = await stubApi(route => {
      if (route === 'GET /connection-calls') {
        return { body: { items: waiting } };
      }
      if (route === 'GET /connection-calls/call-1') {
        return { body: { ...CALL, state, ...(state === 'asks' ? ASKS : {}) } };
      }
      if (route === 'POST /connection-calls/call-1/allow') {
        return {
          body: asks ? { ...CALL, ...ASKS } : { ...CALL, state: 'sent' },
        };
      }
      if (route === 'POST /connection-calls/call-1/answer') {
        return { body: { ...CALL, state: 'sent' } };
      }
      if (route === 'POST /connection-calls/call-1/refuse') {
        return { body: { ...CALL, state: 'refused' } };
      }
      if (route === 'POST /connections') {
        return { status: 201, body: CONNECTION };
      }
      return { body: CONNECTION };
    });
  });

  afterEach(async () => {
    await api.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  const cli = (args: string[], ask?: (q: string) => Promise<boolean>) =>
    runCli(['connection', ...args], {
      home,
      env: api.env,
      ...(ask === undefined ? {} : { ask }),
    });
  const posted = () => api.asked.filter(a => !a.startsWith('GET'));

  it('shows what the service asks after an approval, and how to answer', async () => {
    asks = true;
    const { code, out } = await cli(['approve', 'call-1', '--yes']);
    expect(code).toBe(EXIT.ok);
    expect(out).toContain('github asks you, in its own words:');
    expect(out).not.toContain('\u202e');
    expect(out).toContain('It can be undone.');
    expect(out).toContain('mail: Mail them (may be left out)');
    expect(out).toContain(
      'answer call-1 yes --set guests=<number> --question q1'
    );
  });

  it('answers with values of the right kind, or with no', async () => {
    state = 'asks';
    const yes = await cli([
      'answer',
      'call-1',
      'yes',
      '--set',
      'guests=2',
      'mail=no',
      '--yes',
    ]);
    expect(yes.out).toContain('Sent.');
    await cli(['answer', 'call-1', 'no']);
    expect(posted()).toEqual([
      'POST /connection-calls/call-1/answer {"question":"q1","yes":true,"values":{"guests":2,"mail":false}}',
      'POST /connection-calls/call-1/answer {"question":"q1","yes":false}',
    ]);
  });

  it('shows the question before a yes, unless you name it', async () => {
    state = 'asks';
    const answer = ['answer', 'call-1', 'yes', '--set', 'guests=2'];
    const no = await cli(answer, async () => false);
    expect(no.out).toContain('It can be undone.');
    expect(posted()).toEqual([]);
    await cli([...answer, '--question', 'q0']);
    expect(posted()).toEqual([
      'POST /connection-calls/call-1/answer {"question":"q0","yes":true,"values":{"guests":2}}',
    ]);
  });

  it('sends no answer that is wrong, or that nothing asks for', async () => {
    state = 'asks';
    for (const pair of ['guests=two', 'mail=maybe', 'other=1', 'guests']) {
      const { code } = await cli(['answer', 'call-1', 'yes', '--set', pair]);
      expect(code, pair).not.toBe(EXIT.ok);
    }
    state = 'sent';
    expect((await cli(['answer', 'call-1', 'yes'])).err).toContain(
      'asks nothing now'
    );
    expect(posted()).toEqual([]);
  });

  it('lists what waits, or says that nothing does', async () => {
    const { code, out } = await cli(['calls']);
    expect(code).toBe(EXIT.ok);
    expect(out).toContain('github/issue_write');
    expect(out).toContain('Kai');
    waiting = [];
    expect((await cli(['calls'])).out).toContain('No call waits for you.');
  });

  it('shows all of a call, with hidden characters in sight', async () => {
    const { out } = await cli(['call', 'call-1']);
    expect(out).toContain('https://api.githubcopilot.com/mcp/');
    expect(out).toContain('Kai');
    expect(out).toContain('Shop');
    expect(out).toContain('"Hello\\u202e there"');
    expect(out).toContain('"bug"');
  });

  it('shows a call and asks before it approves it', async () => {
    const questions: string[] = [];
    const no = await cli(['approve', 'call-1'], async question => {
      questions.push(question);
      return false;
    });
    expect(no.out).toContain('"labels"');
    expect(questions).toEqual(['Send this?']);
    expect(posted()).toEqual([]);
    const yes = await cli(['approve', 'call-1', '--yes']);
    expect(yes.out).toContain('Sent.');
    expect(posted()).toEqual(['POST /connection-calls/call-1/allow {}']);
  });

  it('says what remembering means before it remembers', async () => {
    const { out } = await cli(['approve', 'call-1', '--remember', '--yes']);
    expect(out).toContain('in every project with this connection');
    expect(posted()).toEqual([
      'POST /connection-calls/call-1/allow {"remember":true}',
    ]);
  });

  it('approves nothing that no longer waits', async () => {
    state = 'closed';
    const { code, err } = await cli(['approve', 'call-1', '--yes']);
    expect(code).not.toBe(EXIT.ok);
    expect(err).toContain('nothing to approve');
    expect(posted()).toEqual([]);
  });

  it('refuses with a word why, and turns the tool off when asked', async () => {
    await cli(['refuse', 'call-1', 'not today']);
    const { out } = await cli(['refuse', 'call-1', '--remember']);
    expect(out).toContain('off now');
    expect(posted()).toEqual([
      'POST /connection-calls/call-1/refuse {"why":"not today"}',
      'POST /connection-calls/call-1/refuse {"remember":true}',
    ]);
  });

  it('says of each tool that is on whether it is allowed or asks', async () => {
    const { out } = await cli(['show', 'github']);
    expect(out).toContain('on, asks first');
    expect(out).toContain('on, allowed');
  });

  it('leaves it to the office whether a tool asks', async () => {
    await cli(['allow', 'github', 'issue_write', '--yes']);
    expect(posted()).toEqual([
      'PUT /connections/github/tools {"tools":[{"name":"issue_write","version":"v1","on":true}]}',
    ]);
  });

  it('can have a tool ask, also one that reads', async () => {
    await cli(['allow', 'github', 'issue_read', '--ask', '--yes']);
    expect(posted()[0]).toContain('"ask":true');
  });

  it('warns and confirms before a tool sends without asking', async () => {
    const questions: string[] = [];
    const { out } = await cli(
      ['allow', 'github', 'issue_write', '--without-asking'],
      async question => {
        questions.push(question);
        return false;
      }
    );
    expect(out).toContain('goes out unseen');
    expect(questions[0]).toContain('without asking');
    expect(posted()).toEqual([]);
  });

  it('adds GitHub with the tools that send', async () => {
    await cli(['add', 'github', '--sending', '--api-key', 'k']);
    expect(posted()[0]).toContain('"sending":true');
    const none = await cli(['add', 'github', '--sending']);
    expect(none.err).toContain('rights it needs to write');
    const own = await cli([
      'add',
      'mine',
      '--url',
      'https://example.com/mcp',
      '--sending',
    ]);
    expect(own.code).not.toBe(EXIT.ok);
  });
});

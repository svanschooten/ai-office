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

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-calls-'));
    waiting = [CALL];
    state = 'waiting';
    api = await stubApi(route => {
      if (route === 'GET /connection-calls') {
        return { body: { items: waiting } };
      }
      if (route === 'GET /connection-calls/call-1') {
        return { body: { ...CALL, state } };
      }
      if (route === 'POST /connection-calls/call-1/allow') {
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

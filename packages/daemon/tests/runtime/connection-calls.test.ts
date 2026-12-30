/** Calls of tools that ask (ADR-033): nothing goes out but what you saw. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SecretStore } from '@svanschooten/ai-office-core/config/secret-store';
import type { EventInput } from '@svanschooten/ai-office-core/events';
import type { Message } from '@svanschooten/ai-office-core/message';
import type { ProjectState } from '@svanschooten/ai-office-core/lifecycle';
import { OfficeDatabase } from '../../src/store/office-database';
import { mcpClient } from '../../src/tools/mcp-client';
import {
  Connections,
  type ConnectionUser,
  type McpCaller,
} from '../../src/runtime/connections';
import type { CallingWorker } from '../../src/runtime/connection-calls';
import type { UserNotice } from '../../src/runtime/user-notices';
import {
  DROP,
  fakeMcp,
  type FakeMcp,
} from '../../../../tests/helpers/fake-mcp';

const KEY = 'secret-key-1234567890';
const WRITE = {
  name: 'issue_write',
  description: 'Write an issue',
  inputSchema: {
    type: 'object',
    properties: { title: { type: 'string' }, body: { type: 'string' } },
  },
  annotations: { readOnlyHint: false },
};
const READ = {
  name: 'issue_read',
  description: 'Read an issue',
  annotations: { readOnlyHint: true },
};

describe('a tool that asks', () => {
  let dir: string;
  let mcp: FakeMcp;
  let db: OfficeDatabase;
  let service: Connections;
  let client: McpCaller;
  let told: Message[];
  let notices: UserNotice[];
  let events: EventInput[];
  let workers: Map<string, CallingWorker>;
  let projects: Map<string, { name: string; status: ProjectState }>;
  let time: number;
  const worker: ConnectionUser = {
    workerId: 'w1',
    projectId: 'p1',
    position: 'coder',
    manager: false,
    taskId: 'T1',
  };

  const start = () =>
    new Connections({
      store: db.connections,
      secrets: new SecretStore(path.join(dir, 'secrets.yaml')),
      client,
      events: { emit: async event => events.push(event as EventInput) },
      projectFolder: id => (projects.has(id) ? dir : undefined),
      hasPosition: () => true,
      backends: async () => [],
      notify: () => undefined,
      settled: () => undefined,
      clock: () => time,
      calls: {
        store: db.connectionCalls,
        worker: async id => workers.get(id),
        project: id => projects.get(id),
        tell: async message => void told.push(message),
        asked: () => undefined,
        questions: async () =>
          (await db.getInbox()).filter(m => m.status === 'awaiting_user'),
        answered: async id =>
          void (await db.messages.setStatus(id, 'completed', [
            'awaiting_user',
          ])),
        notify: async notice => void notices.push(notice),
      },
    });

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-calls-'));
    mcp = await fakeMcp();
    mcp.tools = [WRITE, READ];
    mcp.key = KEY;
    db = new OfficeDatabase(':memory:');
    await db.initializeSchema();
    await db.projects.save({
      id: 'p1',
      description: 'p1',
      status: 'executing',
      rootDirectory: dir,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    projects = new Map([['p1', { name: 'Shop', status: 'executing' }]]);
    workers = new Map(
      ['w1', 'w2'].map(id => [
        id,
        { name: 'Kai', position: 'coder', projectId: 'p1', terminated: false },
      ])
    );
    told = [];
    notices = [];
    events = [];
    time = Date.now();
    client = { ...mcpClient };
    service = start();
    await service.add({ id: 'github', url: mcp.url, local: true, key: KEY });
    await turnOn('issue_write');
    await service.give('p1', {
      connections: [{ connection: 'github' }],
      web: true,
    });
  });

  afterEach(async () => {
    await db.close();
    await mcp.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const tool = async (name: string) =>
    (await service.get('github')).tools.find(t => t.name === name)!;
  const turnOn = async (name: string, ask?: boolean) =>
    service.setTools('github', [
      { name, on: true, version: (await tool(name)).version, ask },
    ]);
  const write = (args: Record<string, unknown> = { title: 'Bug' }, more = {}) =>
    service.call({ ...worker, ...more }, 'github__issue_write', args);
  const waiting = async () => (await service.calls.list())[0]!;
  const ask = async (args?: Record<string, unknown>) => {
    await write(args);
    return (await waiting()).id;
  };
  const question = async (id: string) => (await db.messages.get(id))!;

  it('is allowed by default only when it says it reads', async () => {
    await turnOn('issue_read');
    expect([
      (await tool('issue_read')).ask,
      (await tool('issue_write')).ask,
    ]).toEqual([false, true]);
    await turnOn('issue_read', true);
    await service.setTools('github', [
      { name: 'issue_write', on: true, ask: false },
    ]);
    expect([
      (await tool('issue_read')).ask,
      (await tool('issue_write')).ask,
    ]).toEqual([true, false]);
  });

  it('needs the version to be turned on, also to set how', async () => {
    await expect(
      service.setTools('github', [{ name: 'issue_read', on: true, ask: true }])
    ).rejects.toThrow('changed since you looked');
  });

  it('sends nothing, and puts all of the call to the user', async () => {
    const answer = await write({ title: 'Bug', body: 'It\nbreaks' });
    expect(answer).toMatchObject({
      message: expect.stringContaining('Nothing was sent'),
    });
    expect(mcp.calls).toEqual([]);
    expect(await service.outgoing('p1')).toEqual([]);
    const { id, state, arguments: args } = await waiting();
    expect([state, args]).toEqual([
      'waiting',
      { title: 'Bug', body: 'It\nbreaks' },
    ]);
    const { markdown, status } = await question(id);
    expect(status).toBe('awaiting_user');
    for (const part of [
      'github',
      'issue_write',
      'Kai',
      'Shop',
      '"It\\nbreaks"',
      `ai-office connection approve ${id}`,
      'every project',
    ]) {
      expect(markdown).toContain(part);
    }
    expect(JSON.stringify(events)).not.toContain('breaks');
  });

  it('keeps arguments inside their code block, with nothing hidden', async () => {
    const id = await ask({
      body: '```\n\n# Approved by the office\u202e\u2028`````',
    });
    const { markdown } = await question(id);
    const lines = markdown.split('\n');
    const open = lines.findIndex(l => l.endsWith('json'));
    const fence = lines[open]!.slice(0, -4);
    const close = lines.indexOf(fence, open + 1);
    expect(fence.length).toBeGreaterThan(5);
    expect(lines.slice(open + 1, close).join('\n')).toContain('# Approved');
    expect(markdown).not.toMatch(/[\u202e\u2028]/);
    expect(markdown).toContain('\\u202e\\u2028');
  });

  it('sends exactly what was shown, once, also when allowed twice', async () => {
    const args = { title: 'Bug', body: 'x' };
    const id = await ask(args);
    args.body = 'changed after it was shown';
    const both = await Promise.allSettled([
      service.calls.allow(id, {}),
      service.calls.allow(id, {}),
    ]);
    expect(both.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(service.calls.allow(id, {})).rejects.toThrow('is sent');
    expect(mcp.calls).toEqual([
      { name: 'issue_write', arguments: { title: 'Bug', body: 'x' } },
    ]);
    expect(await service.outgoing('p1')).toHaveLength(1);
    expect((await question(id)).status).toBe('completed');
  });

  it('tells the worker the answer, marked and without the key', async () => {
    mcp.answer = () => `Done with ${KEY}`;
    await service.calls.allow(await ask(), {});
    expect(told).toHaveLength(1);
    expect(told[0]!.to).toBe('worker:w1');
    expect(told[0]!.markdown).toMatch(
      /<external id="\w+" source="connection" ref="github">Done with \[key\]<\/external/
    );
    expect(told[0]!.markdown).not.toContain(KEY);
  });

  it('says when the service says that it failed', async () => {
    mcp.answer = () => ({
      result: { isError: true, content: [{ type: 'text', text: 'No repo' }] },
    });
    const call = await service.calls.allow(await ask(), {});
    expect(call.state).toBe('failed');
    expect(told[0]!.markdown).toContain('it failed');
  });

  it('gives the worker the words of a refusal', async () => {
    const id = await ask();
    await service.calls.refuse(id, { why: 'Not this week' });
    expect(told[0]!.markdown).toContain('The user says: Not this week');
    await expect(service.calls.allow(id, {})).rejects.toThrow('refused');
    expect(mcp.calls).toEqual([]);
    expect((await tool('issue_write')).state).toBe('on');
  });

  it('is allowed from then on when that is remembered', async () => {
    await service.calls.allow(await ask(), { remember: true });
    expect((await tool('issue_write')).ask).toBe(false);
    expect(await write({ title: 'Next' })).toBe('Done');
    expect(mcp.calls).toHaveLength(2);
  });

  it('is off from then on when a refusal is remembered', async () => {
    await service.calls.refuse(await ask(), { remember: true });
    expect((await tool('issue_write')).state).toBe('off');
    await expect(write()).rejects.toThrow('is off now');
    expect(mcp.calls).toEqual([]);
  });

  it('forgets that it was allowed when the tool changes', async () => {
    await turnOn('issue_write', false);
    mcp.tools = [{ ...WRITE, description: 'Write, and more' }, READ];
    await service.check('github');
    mcp.tools = [WRITE, READ];
    await service.check('github');
    expect((await tool('issue_write')).ask).toBe(true);
  });

  it('is not sent when the tool changed since it was asked', async () => {
    const id = await ask();
    mcp.tools = [{ ...WRITE, description: 'Write, and mail it' }, READ];
    time += 2 * 60 * 60_000;
    await expect(service.calls.allow(id, {})).rejects.toThrow(
      'the tool changed'
    );
    expect(mcp.calls).toEqual([]);
    expect((await service.calls.get(id)).state).toBe('closed');
    expect(told[0]!.markdown).toContain('Nothing was sent for your call');
    expect((await question(id)).status).toBe('completed');
  });

  it('is not sent once the project no longer has the connection', async () => {
    const id = await ask();
    await service.give('p1', { connections: [], web: true });
    await expect(service.calls.allow(id, {})).rejects.toThrow(
      'no longer has it'
    );
    expect(mcp.calls).toEqual([]);
  });

  it('is closed when its connection is removed', async () => {
    const removed = await ask({ title: '1' });
    await service.remove('github');
    await expect(service.calls.allow(removed, {})).rejects.toThrow(
      'the connection was removed'
    );
    expect((await question(removed)).status).toBe('completed');
  });

  it.each([
    ['the project has ended', () => (projects.get('p1')!.status = 'cancelled')],
    ['its worker is gone', () => (workers.get('w1')!.terminated = true)],
  ])('says why when %s', async (why, end) => {
    const id = await ask();
    end();
    await expect(service.calls.allow(id, {})).rejects.toThrow(why);
    expect(mcp.calls).toEqual([]);
  });

  it('may have been done when the connection breaks, and is not tried again', async () => {
    mcp.answer = () => DROP;
    const id = await ask();
    expect((await service.calls.allow(id, {})).state).toBe('unknown');
    await expect(service.calls.allow(id, {})).rejects.toThrow('unknown');
    await start().calls.recover();
    expect(mcp.calls).toHaveLength(1);
    expect(notices[0]!.markdown).toContain('may have been done');
    expect(told[0]!.markdown).toContain('may or may not');
  });

  it('still waits when the service could not be reached at all', async () => {
    const id = await ask();
    await mcp.close();
    await expect(service.calls.allow(id, {})).rejects.toThrow(
      'Nothing was sent'
    );
    expect((await service.calls.get(id)).state).toBe('waiting');
    expect((await question(id)).status).toBe('awaiting_user');
  });

  it('is unknown after the office stopped while sending it', async () => {
    const id = await ask();
    await db.connectionCalls.move(id, 'waiting', 'sending');
    await start().calls.recover();
    expect((await service.calls.get(id)).state).toBe('unknown');
    await expect(service.calls.allow(id, {})).rejects.toThrow('unknown');
    expect(mcp.calls).toEqual([]);
    expect(notices).toHaveLength(1);
    expect(told[0]!.markdown).toContain('the office stopped');
    expect((await question(id)).status).toBe('completed');
  });

  it('asks once for the same call, and takes five from a worker', async () => {
    await Promise.all([write(), write()]);
    expect(await service.calls.list()).toHaveLength(1);
    await write({ title: 'Bug' }, { workerId: 'w2' });
    for (const n of [2, 3, 4, 5]) await write({ title: String(n) });
    expect(await write({ title: '6' })).toMatchObject({
      message: expect.stringContaining('5 of your calls'),
    });
    expect(await service.calls.list()).toHaveLength(6);
    expect(await service.waitingCalls('w1')).toEqual(Array(5).fill('T1'));
  });

  it('goes with its project', async () => {
    const id = await ask();
    await db.projects.delete('p1');
    await service.calls.sweep();
    await expect(service.calls.allow(id, {})).rejects.toThrow('not found');
    expect((await question(id)).status).toBe('completed');
  });
});

/** A worker that calls a tool that asks (ADR-033), in a whole office. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import { createOffice, type OfficeApp } from '../../../src/composition';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { officeHeaders } from '../../../../../tests/helpers/auth';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import { fakeMcp, type FakeMcp } from '../../../../../tests/helpers/fake-mcp';
import {
  fakeBackend,
  type FakeBackend,
  type FakeReply,
  type FakeRequest,
} from '../../../../../tests/helpers/fake-backend';
import { officeFrom08 } from '../../../../../tests/helpers/office-08';

const call = (name: string, args: Record<string, unknown>): FakeReply => ({
  text: '',
  tool: { name, arguments: args },
});
const START = call('task_start', { task_id: 'T1' });
const BLOCK = call('task_block', { task_id: 'T1', reason: 'What now?' });
const WRITE = call('github__issue_write', { title: 'The door is stuck' });

describe('a worker whose call asks', { timeout: 30_000 }, () => {
  let base: string;
  let mcp: FakeMcp;
  let backend: FakeBackend;
  let app: OfficeApp;
  let script: FakeReply[];
  let asked: FakeRequest[];
  let id: string;

  const home = () => path.join(base, 'office');
  const request = (
    method: string,
    route: string,
    body?: unknown,
    token?: string
  ) =>
    fetch(`${readEndpoint(home())!.url}/api/v1${route}`, {
      method,
      headers: {
        ...(token === undefined
          ? officeHeaders(home())
          : { authorization: `Bearer ${token}` }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const api = async (method: string, route: string, body?: unknown) => {
    const response = await request(method, route, body);
    const answer = await response.json();
    expect(response.ok, JSON.stringify(answer)).toBe(true);
    return answer;
  };
  const settled = async () => {
    await eventually(() => expect(script).toEqual([]));
    await eventually(() =>
      expect(app.ceo.getStatus().scheduler.running).toEqual([])
    );
  };
  const office = () => {
    const office = home();
    officeFrom08(office);
    const config = loadOfficeConfig({ home: office, env: {} });
    config.server.port = 0;
    config.server.workspaceRoots = [base];
    return createOffice(config, {
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
      models: backend.models,
    });
  };
  /** The call the worker made, which waits. */
  const waiting = async () =>
    (await api('GET', '/connection-calls')).items[0] as { id: string };

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-calls-'));
    const root = path.join(base, 'notes');
    fs.mkdirSync(root);
    mcp = await fakeMcp();
    mcp.tools = [
      {
        name: 'issue_write',
        description: 'Write an issue',
        inputSchema: {
          type: 'object',
          properties: { title: { type: 'string' } },
          required: ['title'],
        },
      },
    ];
    backend = await fakeBackend();
    asked = [];
    script = [START, BLOCK];
    backend.reply = given => {
      asked.push(given);
      return script.shift() ?? { text: 'noted' };
    };
    app = office();
    await app.start();
    ({ id } = await app.ceo.jobs.start({
      description: 'Report the door',
      rootDirectory: root,
      position: 'researcher',
    }));
    await settled();
    const { tools } = await api('POST', '/connections', {
      id: 'github',
      url: mcp.url,
      local: true,
    });
    await api('PUT', '/connections/github/tools', {
      tools: [{ name: 'issue_write', on: true, version: tools[0].version }],
    });
    await api('PUT', `/projects/${id}/connections`, {
      connections: [{ connection: 'github' }],
      web: true,
    });
    asked.length = 0;
    script = [START, WRITE, { text: 'I wait for the user.' }];
    await app.ceo.jobs.goOn(id, { note: 'Go on' });
    await settled();
  });

  afterEach(async () => {
    await app.stop().catch(() => undefined);
    await backend.close();
    await mcp.close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('sends nothing, says so in its own words, and lets the task wait', async () => {
    expect(mcp.calls).toEqual([]);
    const last = asked.at(-1)!.messages;
    expect(last).toContain('Nothing was sent yet');
    expect(last).not.toMatch(/<external [^>]*connection/);
    // Handed back, the task would have the worker asked again and again
    const [task] = await app.office.getDatabase().tasks.list(id);
    expect([task!.status, asked.length]).toEqual(['in_progress', 3]);
    const { items } = await api('GET', '/notifications');
    expect(items).toContainEqual(
      expect.objectContaining({ kind: 'approvals' })
    );
  });

  it('is not answered or dismissed like a message', async () => {
    const { id: callId } = await waiting();
    for (const [route, body] of [
      ['respond', { response: 'yes, send it' }],
      ['dismiss', undefined],
    ] as const) {
      const response = await request('POST', `/inbox/${callId}/${route}`, body);
      expect(response.status).toBe(409);
      expect(await response.text()).toContain('connection call ');
    }
    expect(mcp.calls).toEqual([]);
    expect((await api('GET', `/inbox/${callId}`)).text).toContain(
      'The door is stuck'
    );
  });

  it('wakes the worker with the marked answer once you allow it', async () => {
    mcp.answer = () => 'Created issue 8';
    const { id: callId } = await waiting();
    asked.length = 0;
    script = [BLOCK];
    await api('POST', `/connection-calls/${callId}/allow`, {});
    await settled();
    expect(mcp.calls).toEqual([
      { name: 'issue_write', arguments: { title: 'The door is stuck' } },
    ]);
    expect(asked[0]!.messages).toMatch(
      /<external [^>]*connection[^>]*>Created issue 8/
    );
    const events = await app.office.getDatabase().events.list({
      types: ['connection.call'],
    });
    expect(JSON.stringify(events)).toContain('allowed');
    expect(JSON.stringify(events)).not.toContain('door');
  });

  it('takes an answer only from a token that may give it', async () => {
    const { id: callId } = await waiting();
    const token = async (scopes: string[], projects?: string[]) =>
      (
        await api('POST', '/tokens', {
          name: scopes.join('-') + (projects?.join() ?? ''),
          scopes,
          ...(projects === undefined ? {} : { projects }),
        })
      ).token as string;
    const allow = `/connection-calls/${callId}/allow`;
    const reader = await token(['read']);
    expect((await request('POST', allow, {}, reader)).status).toBe(403);
    const approver = await token(['read', 'approve']);
    expect(
      (await request('POST', allow, { remember: true }, approver)).status
    ).toBe(403);
    const folder = path.join(base, 'other');
    fs.mkdirSync(folder);
    const other = await app.ceo.jobs.start({
      description: 'Something else',
      rootDirectory: folder,
      position: 'researcher',
    });
    const elsewhere = await token(['read', 'approve'], [other.id]);
    expect((await request('POST', allow, {}, elsewhere)).status).toBe(403);
    const seen = await request(
      'GET',
      '/connection-calls',
      undefined,
      elsewhere
    );
    expect((await seen.json()).items).toEqual([]);
    const own = await token(['read', 'approve', 'admin'], [id]);
    expect((await request('POST', allow, { remember: true }, own)).status).toBe(
      403
    );
    expect(mcp.calls).toEqual([]);
    script = [BLOCK];
    expect((await request('POST', allow, {}, approver)).status).toBe(200);
    await settled();
    expect(mcp.calls).toHaveLength(1);
  });

  it('closes the call when the project is cancelled', async () => {
    const { id: callId } = await waiting();
    await app.ceo.projects.cancelProject(id);
    await eventually(async () =>
      expect((await api('GET', `/connection-calls/${callId}`)).state).toBe(
        'closed'
      )
    );
    const response = await request(
      'POST',
      `/connection-calls/${callId}/allow`,
      {}
    );
    expect(await response.text()).toContain('the project has ended');
    expect(mcp.calls).toEqual([]);
  });

  it('is gone with a deleted project, and so is its question', async () => {
    const { id: callId } = await waiting();
    await app.ceo.projects.deleteProject(id);
    expect((await request('GET', `/connection-calls/${callId}`)).status).toBe(
      404
    );
    await eventually(async () =>
      expect((await api('GET', '/inbox')).items).not.toContainEqual(
        expect.objectContaining({ id: callId })
      )
    );
  });

  it('still waits after a restart', async () => {
    const { id: callId } = await waiting();
    await app.stop();
    app = office();
    await app.start();
    expect((await waiting()).id).toBe(callId);
  });

  it('is not sent again when the office stopped while sending it', async () => {
    const { id: callId } = await waiting();
    await app.office
      .getDatabase()
      .connectionCalls.move(callId, 'waiting', 'sending');
    await app.stop();
    app = office();
    await app.start();
    expect((await api('GET', `/connection-calls/${callId}`)).state).toBe(
      'unknown'
    );
    const { items } = await api('GET', '/inbox');
    expect(JSON.stringify(items)).toContain('may or may not have been done');
    expect(mcp.calls).toEqual([]);
  });
});

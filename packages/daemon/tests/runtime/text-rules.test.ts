/** No model gets the text of a project against its rule (ADR-036). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { createOffice, type OfficeApp } from '../../src/composition';
import { ExecutionService } from '../../src/runtime/execution/service';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import { officeHeaders } from '../../../../tests/helpers/auth';
import { stubEmbedder } from '../../../../tests/helpers/office';
import { eventually } from '../../../../tests/helpers/eventually';
import {
  fakeBackend,
  type FakeBackend,
  type FakeReply,
} from '../../../../tests/helpers/fake-backend';

const call = (name: string, args: Record<string, unknown>): FakeReply => ({
  text: '',
  tool: { name, arguments: args },
});
const START = call('task_start', { task_id: 'T1' });
const BLOCK = call('task_block', { task_id: 'T1', reason: 'What now?' });

const position = (id: string, backend: string, model: string) =>
  [
    `id: ${id}`,
    `name: ${id}`,
    'description: Reads',
    `default_backend: ${backend}`,
    `default_model: ${model}`,
    'system_prompt: You read the notes that you are asked about, and tell.',
    'tools:',
    '  allowed: []',
  ].join('\n');

describe('the rule on the text of a project', { timeout: 30_000 }, () => {
  let base: string;
  let backend: FakeBackend;
  let app: OfficeApp;
  let script: (FakeReply | (() => Promise<FakeReply>))[];
  const home = () => path.join(base, 'office');

  const request = async (method: string, route: string, body?: unknown) => {
    const response = await fetch(
      `${readEndpoint(home())!.url}/api/v1${route}`,
      {
        method,
        headers: {
          ...officeHeaders(home()),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }
    );
    return { status: response.status, body: await response.json() };
  };
  const api = async (method: string, route: string, body?: unknown) => {
    const { status, body: answer } = await request(method, route, body);
    expect(status, JSON.stringify(answer)).toBeLessThan(300);
    return answer;
  };
  const refused = async (method: string, route: string, body?: unknown) => {
    const { status, body: answer } = await request(method, route, body);
    expect(status, JSON.stringify(answer)).toBe(422);
    return JSON.stringify(answer);
  };
  const folder = (name: string) => {
    const dir = path.join(base, name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const job = (name: string, more: Record<string, unknown>) => ({
    description: 'Read the SECRET notes',
    rootDirectory: folder(name),
    ...more,
  });
  const resting = async () => {
    await eventually(() => expect(script).toEqual([]));
    await eventually(() =>
      expect(app.ceo.getStatus().scheduler.running).toEqual([])
    );
  };
  const models = () => new Set(backend.requests.map(r => r.model));
  const workerOf = async (id: string) =>
    (await app.office.getDatabase().workers.listActive()).find(
      w => w.config.current_project === id
    )!;
  const moveCeo = (to: string, model: string) =>
    api('PATCH', '/ceo', { backend: to, model });
  const askCeo = async (projectId?: string) => {
    const { id } = await api('POST', '/messages', {
      to: 'ceo',
      intent: 'request',
      subject: 'How is it going?',
      markdown: 'How is it going?',
      projectId,
    });
    let answer = '';
    await eventually(async () => {
      const mail = await app.office.getDatabase().messages.mailbox('user');
      answer = mail.find(m => m.replyTo === id)?.markdown ?? '';
      expect(answer).not.toBe('');
    });
    return answer;
  };

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-text-'));
    const positions = path.join(home(), 'positions');
    fs.mkdirSync(positions, { recursive: true });
    fs.writeFileSync(
      path.join(positions, 'reader.yaml'),
      position('reader', 'cloud', 'cloud-model')
    );
    const config = loadOfficeConfig({ home: home(), env: {} });
    config.server.port = 0;
    config.server.workspaceRoots = [base];
    for (const [id, url] of [
      ['home', 'http://127.0.0.1:1/v1'],
      ['cloud', 'https://cloud.example/v1'],
      ['venice', 'https://venice.example/v1'],
    ] as const) {
      config.backends.add(id, { type: 'openai-compatible', url });
    }
    config.backends.update('venice', { private_models: ['venice-private'] });
    backend = await fakeBackend();
    script = [];
    backend.reply = () => {
      const step = script.shift() ?? { text: 'noted' };
      return typeof step === 'function' ? step() : step;
    };
    app = createOffice(config, {
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
      models: backend.models,
    });
    await app.start();
    await moveCeo('home', 'home-model');
  });

  afterEach(async () => {
    await app.stop().catch(() => undefined);
    await backend.close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('starts nothing that a model may not read', async () => {
    const cloud = { backend: 'cloud', model: 'cloud-model' };
    expect(
      await refused('POST', '/jobs', job('a', { ...cloud, textRule: 'local' }))
    ).toContain('cloud-model on cloud');
    const venice = { backend: 'venice', textRule: 'private' };
    await refused('POST', '/jobs', job('a', { ...venice, model: 'other' }));
    await moveCeo('cloud', 'cloud-model');
    expect(
      await refused('POST', '/projects', job('b', { textRule: 'private' }))
    ).toContain('ai-office ceo update');
    await refused('POST', '/routines', {
      ...job('c', { textRule: 'local' }),
      name: 'Report',
      kind: 'project',
      budget: { tokens: 1000 },
      schedule: { at: ['08:00'] },
    });
    expect(backend.requests).toEqual([]);
    expect(app.office.listProjects()).toEqual([]);

    script = [START, BLOCK];
    await api(
      'POST',
      '/jobs',
      job('a', { ...venice, model: 'venice-private' })
    );
    await resting();
    expect(models()).toEqual(new Set(['venice-private']));
  });

  it('gives a worker the model of the CEO when its own may not', async () => {
    script = [START, BLOCK];
    const { id } = await api(
      'POST',
      '/jobs',
      job('a', { position: 'reader', textRule: 'local' })
    );
    await resting();
    expect(models()).toEqual(new Set(['home-model']));
    expect((await workerOf(id)).config).toMatchObject({ backend: 'home' });
  });

  it('follows the setting of the office for what is new', async () => {
    await api('PATCH', '/settings', { privacy: { text_rule: 'local' } });
    const started = await api('POST', '/jobs', job('a', {}));
    expect(started.textRule).toBe('local');
    const other = await api(
      'POST',
      '/jobs',
      job('b', { textRule: 'anywhere' })
    );
    expect(other.textRule).toBe('anywhere');
  });

  it('pauses a project whose worker may not go on, until it moved', async () => {
    script = [START, BLOCK];
    const { id } = await api('POST', '/jobs', job('a', { position: 'reader' }));
    await resting();
    expect(models()).toEqual(new Set(['cloud-model']));

    const changed = await api('PATCH', `/projects/${id}`, {
      textRule: 'local',
    });
    expect(changed).toMatchObject({
      status: 'paused',
      pauseReason: 'text_rule',
      textRule: 'local',
    });
    const mail = await app.office.getDatabase().messages.mailbox('user');
    expect(mail.map(m => m.markdown).join()).toContain('cloud-model on cloud');
    expect(await refused('POST', `/projects/${id}/resume`)).toContain(
      'ai-office worker update'
    );

    const { id: worker } = await workerOf(id);
    const route = `/workers/${worker}`;
    await refused('PATCH', route, { backend: 'venice', model: 'other' });
    await api('PATCH', route, { backend: 'home', model: 'home-model' });
    backend.requests.length = 0;
    script = [START, BLOCK];
    await app.ceo.jobs.goOn(id, { note: 'Go on' });
    await resting();
    expect(models()).toEqual(new Set(['home-model']));
  });

  it('holds from the next request of a turn that is under way', async () => {
    let id = '';
    script = [
      START,
      // The rule without its lifecycle: only the check at the call is left
      async () => {
        app.office.getProject(id)!.textRule = 'local';
        return call('task_note', { task_id: 'T1', note: 'x' });
      },
    ];
    ({ id } = await api('POST', '/jobs', job('a', { position: 'reader' })));
    await eventually(() =>
      expect(app.office.getProject(id)).toMatchObject({
        status: 'paused',
        pauseReason: 'text_rule',
      })
    );
    expect(backend.requests).toHaveLength(2);
  });

  it('asks again after a call waited for its turn', async () => {
    script = [START, BLOCK];
    const { id } = await api('POST', '/jobs', job('a', {}));
    await resting();
    await api('PATCH', '/backends/cloud', { limits: { max_concurrent: 1 } });
    const { scheduler } = app.ceo as unknown as {
      scheduler: import('../../src/runtime/scheduler').Scheduler;
    };
    const slot = await scheduler.backends.for('cloud').acquire();
    let sent = false;
    // As a draft does, which no pause stops
    const waits = (
      app.ceo as unknown as {
        callModel: (
          call: () => Promise<unknown>,
          o: object
        ) => Promise<unknown>;
      }
    ).callModel(
      async () => {
        sent = true;
        return { text: 'noted' };
      },
      {
        projectId: id,
        model: { backend: 'cloud', id: 'cloud-model' },
        background: true,
      }
    );
    const outcome = expect(waits).rejects.toThrow(
      'your computer or network only'
    );
    await new Promise(resolve => setTimeout(resolve, 50));
    app.office.getProject(id)!.textRule = 'local';
    slot.release();
    await outcome;
    expect(sent).toBe(false);
  });

  it('goes by what a backend is now', async () => {
    script = [START, BLOCK];
    const { id } = await api(
      'POST',
      '/jobs',
      job('a', {
        backend: 'venice',
        model: 'venice-private',
        textRule: 'private',
      })
    );
    await resting();
    await api('PATCH', '/backends/venice', { private_models: null });
    backend.requests.length = 0;
    await app.ceo.jobs.goOn(id, { note: 'Go on' }).catch(() => undefined);
    await eventually(() =>
      expect(app.office.getProject(id)?.pauseReason).toBe('text_rule')
    );
    expect(backend.requests).toEqual([]);
  });

  it('keeps a project from a CEO that may not read it', async () => {
    script = [START, BLOCK];
    const { id } = await api('POST', '/jobs', job('a', { textRule: 'local' }));
    await resting();
    await api('PATCH', `/projects/${id}`, { name: 'SECRET name' });
    await moveCeo('cloud', 'cloud-model');
    backend.requests.length = 0;

    expect(await askCeo(id)).toContain('ai-office ceo update');
    expect(backend.requests).toEqual([]);

    expect(await askCeo()).toBe('noted');
    expect(models()).toEqual(new Set(['cloud-model']));
    const sent = JSON.stringify(backend.requests);
    expect(sent).toContain('1 project');
    expect(sent).not.toContain('SECRET');
  });
});

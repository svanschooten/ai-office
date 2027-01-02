import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createECDH, randomBytes } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import {
  credentialsFile,
  readCredentials,
} from '@svanschooten/ai-office-core/credentials';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import { createOffice } from '../src/composition';
import { notifyUser } from '../src/runtime/user-notices';
import { OfficeDatabase } from '../src/store/office-database';
import { ExecutionService } from '../src/runtime/execution/service';
import { testAuth } from '../../../tests/helpers/auth';
import { stubEmbedder } from '../../../tests/helpers/office';
import { officeFrom08 } from '../../../tests/helpers/office-08';

describe('createOffice', () => {
  let home: string;
  let config: OfficeConfig;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-compose-'));
    fs.rmSync(home, { recursive: true });
    officeFrom08(home);
    config = loadOfficeConfig({ home, env: {} });
    // Any free port; the config itself only accepts 1-65535
    config.server.port = 0;
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  const build = (options: { recheckBackendsMs?: number } = {}) =>
    createOffice(config, {
      ...options,
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
    });

  it('closes the notice about the embedding model at the next start', async () => {
    const database = new OfficeDatabase(':memory:');
    await database.initializeSchema();
    await notifyUser(database.messages, {
      subject: 'Wiki search has no model',
      markdown: 'm',
      metadata: { embeddingModel: 'a/b' },
    });
    const app = createOffice(config, {
      database,
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
    });
    await app.start();
    try {
      const inbox = await database.messages.mailbox('user');
      expect(
        inbox.find(m => m.subject === 'Wiki search has no model')?.status
      ).toBe('completed');
    } finally {
      await app.stop();
    }
  });

  it('tells a phone of a notice, not of what waited before the start', async () => {
    const { auth, database } = await testAuth();
    const problem = (text: string) =>
      notifyUser(database.messages, {
        notify: { kind: 'problems', text },
        subject: text,
        markdown: 'SECRET',
      });
    await problem('before');
    const { id } = await auth.tokens.create({ name: 't', scopes: ['read'] });
    const session = await auth.sessions.start(id);
    await database.phones.put({
      id: 'phone',
      sessionId: session.id,
      endpoint: 'https://fcm.googleapis.com/x',
      p256dh: createECDH('prime256v1').generateKeys('base64url'),
      auth: randomBytes(16).toString('base64url'),
      createdAt: '2026-01-01',
    });
    const pushPost = vi.fn().mockResolvedValue(201);
    const app = createOffice(config, {
      database,
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
      pushPost,
    });
    await app.start();
    try {
      await problem('after');
      await vi.waitFor(() => expect(pushPost).toHaveBeenCalledTimes(1), 5000);
    } finally {
      await app.stop();
    }
  });

  it('says in the inbox that a model of your own can not be loaded', async () => {
    vi.stubEnv('AI_OFFICE_OFFLINE', 'true');
    config.global.embedding_model = 'nobody/no-such-model';
    const app = createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      execution: new ExecutionService({ runner: 'disabled' } as any),
    });
    try {
      await app.start();
      await vi.waitFor(
        async () => {
          const inbox = await app.office.getDatabase().getInbox();
          const notice = inbox.find(
            m => m.subject === 'Wiki search has no model'
          );
          expect(notice?.markdown).toContain('nobody/no-such-model');
          expect(notice?.markdown).toContain('had no internet');
        },
        { timeout: 30_000, interval: 100 }
      );
    } finally {
      await app.stop();
      vi.unstubAllEnvs();
    }
  }, 40_000);

  it.each([
    ['egress', 1],
    ['none', 0],
  ] as const)(
    'tells an office with network %s once what egress is now',
    async (network, times) => {
      const file = path.join(home, 'office.db');
      const start = async () => {
        const app = createOffice(config, {
          database: new OfficeDatabase(file),
          embeddings: stubEmbedder(),
          execution: new ExecutionService({ runner: 'disabled' } as any),
        });
        await app.start();
        try {
          const database = app.office.getDatabase();
          await vi.waitFor(async () =>
            expect(await database.state.get('egress_internet_only_told')).toBe(
              'yes'
            )
          );
          const inbox = await database.messages.mailbox('user');
          return inbox.filter(m => m.subject.includes('internet only')).length;
        } finally {
          await app.stop();
        }
      };
      config.global.execution.network = network;
      expect(await start()).toBe(times);
      // Chosen since: whoever sets it now knows what it means
      config.global.execution.network = 'egress';
      expect(await start()).toBe(times);
    }
  );

  it('builds a working office from the config alone', async () => {
    const app = build();
    await app.start();
    try {
      expect(app.ceo.getStatus().isActive).toBe(true);
      expect(app.ceo.getStatus().ceo.status).toBe('idle');
      const server = (app.api as any).server;
      if (!server.listening) {
        await new Promise(r => server.once('listening', r));
      }
      const address = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${address.port}/health`);
      expect(res.status).toBe(200);
    } finally {
      await app.stop();
    }
    expect(app.ceo.getStatus().isActive).toBe(false);
    expect(app.ceo.getStatus().ceo.status).toBe('stopped');
  });

  it('refuses a project on the folder the config folder links to', async () => {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-conf-'));
    const target = path.join(elsewhere, 'config');
    fs.renameSync(config.paths.configDir, target);
    fs.symlinkSync(target, config.paths.configDir);
    config.server.workspaceRoots = [elsewhere];
    const app = build();
    await app.start();
    try {
      const server = (app.api as any).server;
      if (!server.listening) {
        await new Promise(r => server.once('listening', r));
      }
      const { port } = server.address() as AddressInfo;
      const token = readCredentials(credentialsFile(home));
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/projects`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ description: 'x', rootDirectory: target }),
      });
      expect(await res.text()).toContain('AI.Office data folder');
    } finally {
      await app.stop();
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('claims its sandboxes at start, under the same id every time', async () => {
    const claimed: string[] = [];
    const database = new OfficeDatabase(path.join(home, 'office.db'));
    for (let start = 0; start < 2; start++) {
      const execution = new ExecutionService({ runner: 'disabled' } as any);
      vi.spyOn(execution, 'claim').mockImplementation(
        id => void claimed.push(id)
      );
      const app = createOffice(config, {
        database: start === 0 ? database : undefined,
        embeddings: stubEmbedder(),
        execution,
      });
      await app.start();
      await app.stop();
    }

    expect(claimed).toHaveLength(2);
    expect(claimed[1]).toBe(claimed[0]);
  });

  it('builds independent offices: no shared singletons', () => {
    const a = build();
    const b = build();
    expect(a.ceo).not.toBe(b.ceo);
    expect(a.office).not.toBe(b.office);
    expect(a.office.getMessageBus()).not.toBe(b.office.getMessageBus());
  });

  it('applies logging and the model call timeout through what it is given', async () => {
    const configureLogging = vi.fn();
    const limits = { set: vi.fn(), close: vi.fn(async () => undefined) };
    const modelCalls = vi.fn(() => limits);
    config.global.model_calls.timeout_seconds = 42;
    const app = createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
      configureLogging,
      modelCalls,
    });
    expect(configureLogging).toHaveBeenCalledWith(config.global.logging);
    expect(modelCalls).toHaveBeenCalledWith(42_000);
    await app.start();
    await app.stop();
    expect(limits.close).toHaveBeenCalledTimes(1);
  });

  describe('stopping when a part of it fails', () => {
    const start = async () => {
      const limits = { set: vi.fn(), close: vi.fn(async () => undefined) };
      const file = path.join(home, 'office.db');
      const app = createOffice(config, {
        database: new OfficeDatabase(file),
        embeddings: stubEmbedder(),
        execution: new ExecutionService({ runner: 'disabled' } as any),
        modelCalls: () => limits,
      });
      await app.start();
      const server = (app.api as any).server;
      // With the names the web UI beside it takes over
      expect(readEndpoint(home)).toMatchObject({ allowedHosts: [] });
      const running = async () => {
        const again = new OfficeDatabase(file);
        try {
          return await again.state.get('running');
        } finally {
          await again.close();
        }
      };
      return { app, limits, server, running };
    };
    /** Everything after the CEO is closed. */
    const expectClosed = async ({
      app,
      limits,
      server,
    }: Awaited<ReturnType<typeof start>>) => {
      expect(readEndpoint(home)).toBeUndefined();
      expect(server.listening).toBe(false);
      expect(limits.close).toHaveBeenCalledTimes(1);
      await expect(
        app.office.getDatabase().state.get('running')
      ).rejects.toThrow(/closed/i);
    };

    it('goes on after the CEO, and says what failed', async () => {
      const office = await start();
      vi.spyOn(office.app.ceo, 'stop').mockRejectedValue(new Error('no'));
      vi.spyOn(office.app.api, 'close').mockImplementationOnce(async () => {
        office.server.close();
        throw new Error('port stuck');
      });
      await expect(office.app.stop()).rejects.toThrow(
        'could not stop the CEO: no; could not close the API: port stuck'
      );
      await expectClosed(office);
    });

    it('unloads every worker, and leaves the stop marked as not clean', async () => {
      const office = await start();
      let unloaded = false;
      const workers = office.app.office.getActiveWorkers() as Map<string, any>;
      workers.set('a', {
        unload: async () => {
          throw new Error('worker hung');
        },
      });
      workers.set('b', {
        unload: async () => {
          await new Promise(resolve => setTimeout(resolve, 20));
          unloaded = true;
        },
      });
      await expect(office.app.stop()).rejects.toThrow('worker hung');
      expect(unloaded).toBe(true);
      expect(office.app.ceo.getStatus().isActive).toBe(false);
      await expectClosed(office);
      // The next start then pauses the projects, as after a crash
      expect(await office.running()).toBe('1');
    });

    it('marks a stop without failures as clean', async () => {
      const office = await start();
      await office.app.stop();
      await expectClosed(office);
      expect(await office.running()).toBe('0');
    });
  });

  it('asks to connect a provider while no backend answers', async () => {
    config.backends.update('lmstudio', { url: 'http://127.0.0.1:9/v1' });
    const app = build();
    await app.office.initialize();
    const notices = async () =>
      (await app.office.getDatabase().messages.mailbox('user')).filter(
        m => m.metadata?.['connectProvider'] !== undefined
      );
    await app.checkBackends();
    await vi.waitFor(async () => expect(await notices()).toHaveLength(1));
    const [notice] = await notices();
    expect(notice!.subject).toBe('Connect a provider');
    expect(notice!.markdown).toContain('ai-office backend connect anthropic');
    await app.checkBackends();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(await notices()).toHaveLength(1);

    const http = await import('http');
    const server = http.createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: [{ id: 'm' }] }));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      config.backends.update('lmstudio', {
        url: `http://127.0.0.1:${port}/v1`,
      });
      await app.checkBackends();
      expect((await notices())[0]!.status).toBe('completed');
    } finally {
      server.close();
      await app.office.close();
    }
  });

  it('asks to connect a provider again at a later start, once', async () => {
    config.backends.update('lmstudio', { url: 'http://127.0.0.1:9/v1' });
    const database = new OfficeDatabase(':memory:');
    await database.initializeSchema();
    const start = () =>
      createOffice(config, {
        database,
        embeddings: stubEmbedder(),
        execution: new ExecutionService({ runner: 'disabled' } as any),
      });
    const statuses = async () =>
      (await database.messages.mailbox('user'))
        .filter(m => m.metadata?.['connectProvider'] !== undefined)
        .map(m => m.status);

    const first = start();
    await first.checkBackends();
    // Still open: a start doesn't add another
    await start().checkBackends();
    expect(await statuses()).toEqual(['pending']);

    // Settled: this office leaves it at that, the next one asks again
    const [notice] = await database.messages.mailbox('user');
    await database.messages.setStatus(notice!.id, 'completed');
    await first.checkBackends();
    expect(await statuses()).toEqual(['completed']);
    await start().checkBackends();
    expect(await statuses()).toEqual(['pending', 'completed']);
    await database.close();
  });

  it('closes that notice once a backend answers, without being asked', async () => {
    config.backends.update('lmstudio', { url: 'http://127.0.0.1:9/v1' });
    const app = build({ recheckBackendsMs: 20 });
    await app.office.initialize();
    const http = await import('http');
    const server = http.createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: [{ id: 'm' }] }));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const { messages } = app.office.getDatabase();
      await app.checkBackends();
      await vi.waitFor(async () =>
        expect((await messages.mailbox('user'))[0]?.status).toBe('pending')
      );
      const { port } = server.address() as AddressInfo;
      config.backends.update('lmstudio', {
        url: `http://127.0.0.1:${port}/v1`,
      });
      await vi.waitFor(async () =>
        expect((await messages.mailbox('user'))[0]?.status).toBe('completed')
      );
      await vi.waitFor(async () =>
        expect(
          (await app.office.getDatabase().events.list({ limit: 100 })).filter(
            e => e.type === 'message.closed'
          )
        ).toMatchObject([{ data: { to: 'user', status: 'completed' } }])
      );
    } finally {
      server.close();
      await app.office.close();
    }
  });

  it('stops at once while a backend that never answers is tested', async () => {
    const http = await import('http');
    const asked = vi.fn();
    const server = http.createServer(() => asked());
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    config.backends.update('lmstudio', { url: `http://127.0.0.1:${port}/v1` });
    const app = build();
    const insert = vi.spyOn(app.office.getDatabase().messages, 'insert');
    try {
      await app.start();
      const check = app.checkBackends();
      await vi.waitFor(() => expect(asked).toHaveBeenCalled());
      const began = Date.now();
      await app.stop();
      await check;
      // Its timeout is 30 seconds
      expect(Date.now() - began).toBeLessThan(10_000);
      // It doesn't know whether the backend answers, so it doesn't say
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(insert.mock.calls.map(([m]) => m.subject)).not.toContain(
        'Connect a provider'
      );
    } finally {
      server.closeAllConnections();
      server.close();
      await app.stop();
    }
  });

  it('delivers messages to the user inbox', async () => {
    const app = build();
    await app.office.initialize();
    await app.office.getMessageBus().publish({
      id: 'm1',
      from: 'ceo',
      to: 'user',
      intent: 'inform',
      subject: 'Hello',
      markdown: 'Hi',
      createdAt: new Date().toISOString(),
    } as any);
    const inbox = await app.office.getDatabase().getInbox();
    expect(inbox.map(m => m.id)).toContain('m1');
    await app.office.close();
  });

  it('keeps projects, proposals, workers and queued messages across a restart', async () => {
    const boot = () =>
      createOffice(config, {
        embeddings: stubEmbedder(),
        execution: new ExecutionService({ runner: 'disabled' } as any),
      });
    const root = path.join(home, 'work');
    fs.mkdirSync(root, { recursive: true });

    const first = boot();
    await first.office.initialize();
    const now = new Date().toISOString();
    await first.office.addProject({
      id: 'p1',
      name: 'Site',
      description: 'Build a site',
      rootDirectory: root,
      status: 'proposed',
      teamId: 'team-p1',
      createdAt: now,
      updatedAt: now,
    });
    const analysis = { team_composition: [{ position_id: 'coder', count: 1 }] };
    await first.office.saveAnalysis('p1', analysis as any);
    await first.office.saveTeam('team-p1', {
      projectId: 'p1',
      analysis: analysis as any,
      status: 'awaiting_approval',
    });
    const db = first.office.getDatabase();
    await db.workers.saveConfig({
      id: 'worker-ada-1',
      name: 'Ada',
      position: 'coder',
      root_directory: root,
      backend: 'ollama',
      model: 'llama3',
      brave_mode: false,
      spawned_by: 'ceo',
      spawned_at: now,
      status: 'active',
    });
    await db.enqueueMessage({
      id: 'm1',
      type: 'ANALYZE_PROJECT',
      sender: 'SYSTEM',
      payload: { projectId: 'p1' },
      priority: 80,
      createdAt: now,
    });
    await first.office.close();

    const second = boot();
    await second.office.initialize();
    try {
      expect(second.office.getProject('p1')).toMatchObject({
        name: 'Site',
        teamId: 'team-p1',
        createdAt: now,
      });
      expect(second.office.getAnalysis('p1')).toEqual(analysis);
      expect(second.office.getTeam('team-p1')?.status).toBe(
        'awaiting_approval'
      );
      const store = second.office.getDatabase();
      expect((await store.workers.listActive()).map(w => w.id)).toEqual([
        'worker-ada-1',
      ]);
      expect((await store.getMessages()).map(m => m.id)).toEqual(['m1']);
    } finally {
      await second.office.close();
    }
  });
});

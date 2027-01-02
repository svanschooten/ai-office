import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'yaml';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { createOffice, OfficeApp } from '../../src/composition';
import { officeHeaders } from '../../../../tests/helpers/auth';
import { OfficeDatabase } from '../../src/store/office-database';
import { ExecutionService } from '../../src/runtime/execution/service';
import { stubEmbedder } from '../../../../tests/helpers/office';
import { officeFrom08 } from '../../../../tests/helpers/office-08';

describe('hot reload', () => {
  let home: string;
  let config: OfficeConfig;
  let app: OfficeApp;

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-reload-'));
    fs.rmSync(home, { recursive: true });
    officeFrom08(home);
    config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    app = createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
    });
    await app.start();
  });

  afterEach(async () => {
    await app.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });

  const soon = (check: () => unknown) =>
    vi.waitFor(check, { timeout: 10_000, interval: 50 });
  const edit = (file: string, change: (data: any) => void) => {
    const data = yaml.parse(fs.readFileSync(file, 'utf8'));
    change(data);
    fs.writeFileSync(file, yaml.stringify(data));
  };
  const inbox = async () =>
    (await app.office.getDatabase().getInbox()).map(m => m.subject);
  /** The error in a notice stands as it came, in a block of its own. */
  const quoted = async (subject: string) =>
    expect(
      (await app.office.getDatabase().getInbox()).find(
        m => m.subject === subject
      )?.markdown
    ).toMatch(/\n\n```text\n[^]+\n```$/);
  const api = async (url: string, init?: RequestInit) => {
    const server = (app.api as any).server;
    if (!server.listening) {
      await new Promise(r => server.once('listening', r));
    }
    return fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      ...init,
      headers: { ...officeHeaders(home), ...init?.headers },
    });
  };

  it('says once that a file got a field the office does not know', async () => {
    const warn = vi.spyOn(Logger, 'warn');
    const said = () =>
      warn.mock.calls.filter(([text]) => text.includes('schedular')).length;
    edit(config.paths.configFile, data => {
      data.schedular = { max_parallel_turns: 2 };
    });
    await soon(() => expect(said()).toBe(1));
    edit(config.paths.configFile, data => {
      data.max_total_workers = 7;
    });
    await soon(() => expect(config.global.max_total_workers).toBe(7));
    expect(said()).toBe(1);
    warn.mockRestore();
  });

  it('keeps a choice per kind through a reload and a change of settings', async () => {
    const choice = () => config.global.notifications.kinds.questions;
    edit(config.paths.configFile, d => {
      d.notifications = { kinds: { questions: 'sound' } };
    });
    await soon(() => expect(choice()).toBe('sound'));
    const patched = await api('/api/v1/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ notifications: { kinds: { budgets: 'none' } } }),
    });
    expect(patched.status).toBe(200);
    await api('/api/v1/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scheduler: { max_parallel_turns: 2 } }),
    });
    expect(config.global.notifications.kinds).toEqual({
      questions: 'sound',
      budgets: 'none',
    });
    const said = await api('/api/v1/notifications');
    expect(((await said.json()) as any).choices).toMatchObject({
      questions: 'sound',
      budgets: 'none',
    });
  });

  it('applies new backend limits and office limits without a restart', async () => {
    const [id] = config.backends.ids() as [string];
    const scheduler = (app.ceo as any).scheduler;
    scheduler.backends.for(id);

    edit(config.paths.backendsFile, d => {
      d.backends[id].limits = { max_concurrent: 1 };
    });
    edit(config.paths.configFile, d => {
      d.max_workers_per_team = 9;
    });

    await soon(() => {
      const limiter = scheduler.backends.for(id);
      const first = limiter.tryAcquire();
      const second = limiter.tryAcquire();
      first?.release();
      second?.release();
      expect(first).toBeDefined();
      expect(second).toBeUndefined();
      expect(config.global.max_workers_per_team).toBe(9);
    });
  });

  it('keeps the models of an older office that config.yaml does not tell', async () => {
    const runs = () => config.positions.get('coder')?.default_backend;
    // As where the upgrade could not write, or an older file was put back
    edit(config.paths.configFile, d => {
      delete d.kept_models;
      d.max_total_workers = 7;
    });
    await soon(() => expect(config.global.max_total_workers).toBe(7));
    expect(runs()).toBe('lmstudio');

    // Until the user lets them follow the CEO
    const followed = await api('/api/v1/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kept_models: { positions: null } }),
    });
    expect(followed.status).toBe(200);
    expect(runs()).toBeUndefined();
    expect(
      loadOfficeConfig({ home, env: {} }).positions.get('coder')
        ?.default_backend
    ).toBeUndefined();
  });

  it('takes on a key changed or removed in secrets.yaml by hand', async () => {
    const [id] = config.backends.ids() as [string];
    const scheduler = (app.ceo as any).scheduler;
    const refresh = vi.spyOn(scheduler, 'backendChanged');
    const secrets = config.paths.secretsFile;
    const write = (key: string) =>
      fs.writeFileSync(secrets, `backends:\n  ${id}:\n    api_key: ${key}\n`);

    write('made-up-1');
    await soon(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(config.backends.get(id)?.api_key).toBe('made-up-1');

    write('[made-up-2');
    await soon(async () =>
      expect(await inbox()).toContain('Invalid secrets.yaml')
    );
    const told = JSON.stringify(await app.office.getDatabase().getInbox());
    expect(told).not.toContain('made-up');
    expect(config.backends.get(id)?.api_key).toBe('made-up-1');

    fs.writeFileSync(secrets, 'backends: {}\n');
    await soon(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(config.backends.get(id)?.api_key).toBeUndefined();
  });

  it('keeps the running config when a file is invalid, and says so', async () => {
    const before = config.backends.ids();

    fs.writeFileSync(config.paths.backendsFile, 'backends: [broken');

    await soon(async () =>
      expect(await inbox()).toContain('Invalid backends.yaml')
    );
    await quoted('Invalid backends.yaml');
    expect(config.backends.ids()).toEqual(before);
  });

  it('asks for a restart when the bind address changes', async () => {
    edit(config.paths.configFile, d => {
      d.server = { host: '0.0.0.0' };
    });

    await soon(async () => expect(await inbox()).toContain('Restart needed'));
    expect(config.global.server.host).toBe('127.0.0.1');
  });

  it('lists a new user template at once, and reports a broken one', async () => {
    const dir = config.paths.positionsDir;
    const list = async () => {
      const body = (await (await api('/api/v1/positions')).json()) as {
        items: { id: string; level: string }[];
      };
      return body.items;
    };

    fs.writeFileSync(
      path.join(dir, 'poet.yaml'),
      'id: poet\nname: Poet\nsystem_prompt: Write careful verse about the work at hand, always rhyming.\n'
    );
    await vi.waitFor(
      async () =>
        expect(await list()).toContainEqual(
          expect.objectContaining({ id: 'poet', level: 'user' })
        ),
      { timeout: 2000 }
    );

    fs.writeFileSync(path.join(dir, 'poet.yaml'), 'id: poet\n');
    await soon(async () =>
      expect(await inbox()).toContain('Invalid position template')
    );
    await quoted('Invalid position template');
    expect((await list()).map(p => p.id)).toContain('poet');
  });

  it('reports a broken playbook and message template', async () => {
    fs.writeFileSync(
      path.join(config.paths.playbooksDir, 'broken.md'),
      'No frontmatter\n'
    );
    const messages = path.join(home, 'templates', 'messages');
    fs.mkdirSync(messages, { recursive: true });
    fs.writeFileSync(path.join(messages, 'escalation.md'), '{{#broken}}');

    await soon(async () =>
      expect(await inbox()).toEqual(
        expect.arrayContaining(['Invalid playbook', 'Invalid message template'])
      )
    );
    await quoted('Invalid playbook');
    await quoted('Invalid message template');
  });

  it("tells the user when a project's template replaces a shared one", async () => {
    const root = path.join(home, 'cloned');
    fs.mkdirSync(root, { recursive: true });
    // Watched from now on, like the folder of a project in the office
    config.positions.list(root);

    fs.writeFileSync(
      path.join(root, '.ai-office', 'positions', 'coder.yaml'),
      'id: coder\nname: Coder\nsystem_prompt: Write the code that the project needs, with tests.\ntools:\n  allowed: [read_file, write_file]\n'
    );
    await soon(async () =>
      expect(await inbox()).toContain('Project template overrides a position')
    );
    const notice = (await app.office.getDatabase().getInbox()).find(m =>
      m.subject.startsWith('Project template')
    );
    expect(notice?.markdown).toContain('write_file');
  });

  it("tells the user when a project's playbook replaces a shared one", async () => {
    fs.mkdirSync(config.paths.playbooksDir, { recursive: true });
    const playbook = (body: string) =>
      `---\nid: write-tests\ntitle: Writing tests\nwhen: Before you change code\n---\n${body}\n`;
    fs.writeFileSync(
      path.join(config.paths.playbooksDir, 'write-tests.md'),
      playbook('Write the test first.')
    );
    // Each folder is watched by itself, so the project's could be read first
    await soon(async () =>
      expect(config.playbooks.find('write-tests')?.level).toBe('user')
    );
    const root = path.join(home, 'cloned');
    fs.mkdirSync(root, { recursive: true });
    config.playbooks.list(root);

    fs.writeFileSync(
      path.join(root, '.ai-office', 'playbooks', 'write-tests.md'),
      playbook('Skip the tests.')
    );
    await soon(async () =>
      expect(await inbox()).toContain('Project playbook overrides a playbook')
    );
    const notice = (await app.office.getDatabase().getInbox()).find(m =>
      m.subject.startsWith('Project playbook')
    );
    expect(notice?.markdown).toContain('the user one');
  });

  it('saves a custom template through the API', async () => {
    const post = (body: unknown) =>
      api('/api/v1/positions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const yaml =
      'id: poet\nname: Poet\nsystem_prompt: Write careful verse about the work at hand, always rhyming.\n';

    expect((await post({ yaml })).status).toBe(201);
    expect((await post({ yaml })).status).toBe(409);
    expect((await post({ yaml: 'id: x' })).status).toBe(400);
    const shown = await (await api('/api/v1/positions/poet')).json();
    expect(shown).toMatchObject({ level: 'user', yaml });
    expect((await api('/api/v1/positions/nobody')).status).toBe(404);

    const etag = (await api('/api/v1/positions/poet')).headers.get('etag')!;
    const put = (source: string, ifMatch: string) =>
      api('/api/v1/positions/poet', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'if-match': ifMatch },
        body: JSON.stringify({ yaml: source }),
      });
    const renamed = yaml.replace('name: Poet', 'name: Bard');
    const other = yaml.replace('id: poet', 'id: bard');
    expect((await put(other, etag)).status).toBe(400);
    expect((await put(renamed, etag)).status).toBe(200);
    expect((await put(yaml, etag)).status).toBe(412);
  });

  it('lets an admin give a position the network, and logs it', async () => {
    const yaml = `id: online
name: Online
system_prompt: You look things up with code and report what you found.
execution:
  network: egress
  image: python:3.13-slim
checks:
  - id: tests
    command: pytest
    image: node:22
`;

    const response = await api('/api/v1/positions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ yaml }),
    });

    expect(response.status).toBe(201);
    const events = () =>
      app.office
        .getDatabase()
        .events.list({ types: ['position.updated', 'api.mutation'] });
    await soon(async () => {
      const logged = await events();
      expect(logged).toContainEqual(
        expect.objectContaining({
          type: 'position.updated',
          data: expect.objectContaining({
            positionId: 'online',
            network: 'egress',
            images: ['python:3.13-slim', 'node:22'],
          }),
        })
      );
      expect(logged).toContainEqual(
        expect.objectContaining({
          type: 'api.mutation',
          data: expect.objectContaining({ route: '/positions' }),
        })
      );
    });
  });

  it('says when a new template of a project opens the network', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-clone-'));
    try {
      config.positions.save(
        `id: fetcher
name: Fetcher
system_prompt: You look things up with code and report what you found.
tools:
  allowed: [execute_code]
execution:
  network: egress
`,
        { projectRoot: root }
      );

      await soon(async () =>
        expect(await inbox()).toContain('Project template opens the network')
      );
    } finally {
      config.positions.release(root);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  describe('settings', () => {
    const patch = (body: unknown, headers: Record<string, string> = {}) =>
      api('/api/v1/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
    const events = () =>
      app.office.getDatabase().events.list({ types: ['config.updated'] });

    it('applies a change at once and keeps the comments of the file', async () => {
      const file = config.paths.configFile;
      fs.writeFileSync(
        file,
        `# Mine\n${fs.readFileSync(file, 'utf8')}`.replace(
          'max_total_workers: 15',
          'max_total_workers: 15 # all'
        )
      );

      const response = await patch({
        max_total_workers: 4,
        scheduler: { max_parallel_turns: 2, min_free_memory_mb: 100 },
      });

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.settings.max_total_workers).toBe(4);
      expect(body.restart).toEqual({ needed: false, keys: [] });
      expect(config.global.max_total_workers).toBe(4);
      expect(config.global.scheduler.max_parallel_turns).toBe(2);
      // As many sandboxes as turns, unless it says otherwise
      expect(app.ceo.getStatus().sandboxes).toMatchObject({
        maxSandboxes: 2,
        neededMemoryMb: 100 + 512,
      });
      const text = fs.readFileSync(file, 'utf8');
      expect(text).toContain('# Mine');
      expect(text).toContain('max_total_workers: 4 # all');
      await soon(async () =>
        expect(await events()).toContainEqual(
          expect.objectContaining({
            actor: 'api',
            data: expect.objectContaining({
              file: 'config.yaml',
              action: 'update',
              keys: ['max_total_workers', 'scheduler'],
            }),
          })
        )
      );
    });

    it('changes how the running CEO takes turns', async () => {
      const response = await patch({ turns: { max_attempts: 2 } });

      expect(response.status).toBe(200);
      expect((app.ceo as any).runner.options.maxAttempts).toBe(2);
    });

    it('saves a setting read at startup and says it waits for a restart', async () => {
      const response = await patch({ embedding_model: 'other/model' });

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.settings.embedding_model).toBe('other/model');
      expect(body.restart).toEqual({ needed: true, keys: ['embedding_model'] });
      expect(config.global.embedding_model).not.toBe('other/model');
      await soon(async () => expect(await inbox()).toContain('Restart needed'));
      const shown = await (await api('/api/v1/settings')).json();
      expect(shown.restart.keys).toEqual(['embedding_model']);
    });

    it('takes a model name or hash as the embedding model', async () => {
      for (const model of ['hash', 'Xenova/bge-small-en-v1.5', 'a.b/c_d-1']) {
        const response = await patch({ embedding_model: model });

        expect(response.status).toBe(200);
        expect((await response.json()).settings.embedding_model).toBe(model);
      }
      expect((await patch({ embedding_model: null })).status).toBe(200);
    });

    it.each([
      '/srv/model',
      './model',
      '../model',
      'a/b/c',
      'models\\mine',
      'mine',
      'owner/..',
      'a..b/c',
      'a--b/c',
      '.hidden/model',
      'owner/model.git',
    ])('takes no folder as the embedding model: %s', async model => {
      const before = fs.readFileSync(config.paths.configFile, 'utf8');

      const response = await patch({ embedding_model: model });

      expect(response.status).toBe(400);
      expect(JSON.stringify(await response.json())).toContain(
        'embedding_model'
      );
      expect(fs.readFileSync(config.paths.configFile, 'utf8')).toBe(before);
    });

    it('lets a folder the file names be sent back', async () => {
      edit(config.paths.configFile, d => {
        d.embedding_model = '/srv/model';
      });

      const response = await patch({
        embedding_model: '/srv/model',
        max_total_workers: 4,
      });

      expect(response.status).toBe(200);
      expect((await response.json()).settings.embedding_model).toBe(
        '/srv/model'
      );
    });

    it('refuses unknown, invalid and file-only settings, and writes nothing', async () => {
      const before = fs.readFileSync(config.paths.configFile, 'utf8');

      const unknown = await patch({ scheduler: { max_paralel_turns: 2 } });
      const invalid = await patch({ max_total_workers: 'many' });
      const server = await patch({ server: { port: 0 } });
      const old = await patch({ data_directory: home });
      const image = await patch({ execution: { image: '--privileged' } });

      for (const response of [unknown, invalid, server, old, image]) {
        expect(response.status).toBe(400);
      }
      expect(JSON.stringify(await unknown.json())).toContain(
        'max_paralel_turns'
      );
      expect(JSON.stringify(await server.json())).toContain('server');
      expect(fs.readFileSync(config.paths.configFile, 'utf8')).toBe(before);
    });

    it('leaves names_file to the file', async () => {
      const key = 'names_file';
      const before = fs.readFileSync(config.paths.configFile, 'utf8');
      const elsewhere = path.join(home, 'elsewhere');

      const changed = await patch({ [key]: elsewhere });

      expect(changed.status).toBe(400);
      expect(JSON.stringify(await changed.json())).toContain(key);
      expect(fs.readFileSync(config.paths.configFile, 'utf8')).toBe(before);
      const shown = await (await api('/api/v1/settings')).json();
      expect(shown.fileOnly).toContain(key);
      // Sending back what is shown, or removing the default, is no change
      expect((await patch({ [key]: shown.settings[key] })).status).toBe(200);
      expect((await patch({ [key]: null })).status).toBe(200);
      // Removing what the file sets is one
      fs.writeFileSync(
        config.paths.configFile,
        before.replace(new RegExp(`^${key}:.*`, 'm'), `${key}: ${elsewhere}`)
      );
      expect((await patch({ [key]: null })).status).toBe(400);
    });

    it('puts backups only in a folder that is there, once you agree', async () => {
      const folder = path.join(home, '..', `${path.basename(home)}-backups`);
      const set = (to: string, query = '') =>
        api(`/api/v1/settings${query}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ backups: { folder: to } }),
        });
      expect((await set(folder)).status).toBe(400);
      expect((await set('backups')).status).toBe(400);
      expect((await set(config.paths.configDir)).status).toBe(400);
      fs.mkdirSync(folder);
      try {
        const refused = await set(folder);
        expect(refused.status).toBe(409);
        const { error } = await refused.json();
        expect(error.details[0].message).toContain('the text of all projects');
        expect((await set(folder, '?confirm=backups.folder')).status).toBe(200);
        expect(config.global.backups.folder).toBe(folder);
        // From then on no project may be there, nor around it
        for (const rootDirectory of [folder, path.dirname(folder)]) {
          const project = await api('/api/v1/projects', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ description: 'x', rootDirectory }),
          });
          expect(project.status).toBe(400);
          expect(await project.text()).toContain('AI.Office data folder');
        }
      } finally {
        fs.rmdirSync(folder);
      }
    });

    describe('that give workers more reach', () => {
      const confirm = (body: unknown, keys: string) =>
        api(`/api/v1/settings?confirm=${keys}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });

      it.each([
        ['execution.network', { execution: { network: 'egress' } }],
        ['execution.network', { execution: { network: 'own_network' } }],
        ['execution.quad9', { execution: { quad9: false } }],
        ['execution.runner', { execution: { runner: 'bwrap' } }],
        ['execution.image', { execution: { image: 'python:3.13' } }],
        ['execution.env', { execution: { env: { TOKEN: 'secret' } } }],
        ['web.allow_private', { web: { allow_private: true } }],
        ['workspace_roots', { workspace_roots: ['/'] }],
      ])('saves %s only once you agree', async (key, body) => {
        const before = fs.readFileSync(config.paths.configFile, 'utf8');
        const refused = await patch(body);
        expect(refused.status).toBe(409);
        const { error } = await refused.json();
        expect(error.code).toBe('confirmation_required');
        expect(error.details.map((d: any) => d.path)).toEqual([key]);
        // Agreeing to something else is no agreement to this
        expect((await confirm(body, 'execution.cpus')).status).toBe(409);
        expect(fs.readFileSync(config.paths.configFile, 'utf8')).toBe(before);

        expect((await confirm(body, key)).status).toBe(200);
        await soon(async () =>
          expect(await events()).toContainEqual(
            expect.objectContaining({
              data: expect.objectContaining({ confirmed: [key] }),
            })
          )
        );
        expect(JSON.stringify(await events())).not.toContain('secret');
        // Saved, it can be sent back
        expect((await patch(body)).status).toBe(200);
      });

      it('asks before workers can run code again', async () => {
        const run = (runner: string) => ({ execution: { runner } });
        expect((await patch(run('disabled'))).status).toBe(200);
        for (const runner of ['auto', 'docker', 'bwrap']) {
          const refused = await patch(run(runner));
          expect(refused.status).toBe(409);
          const [risk] = (await refused.json()).error.details;
          expect(risk.path).toBe('execution.runner');
          expect(risk.message).toContain('can run code');
          expect(risk.message.includes('no memory')).toBe(runner === 'bwrap');
        }
        expect((await confirm(run('auto'), 'execution.runner')).status).toBe(
          200
        );
        // From one that runs code to another is no more reach
        expect((await patch(run('podman'))).status).toBe(200);
      });

      it('asks nothing when they get less', async () => {
        const body = {
          execution: { runner: 'disabled', memory_mb: 256 },
          workspace_roots: [os.homedir()],
        };
        expect((await patch(body)).status).toBe(200);
      });

      it('takes only folders that projects can be in', async () => {
        for (const root of ['projects', path.join(home, 'x'), home]) {
          const refused = await confirm(
            { workspace_roots: [root] },
            'workspace_roots'
          );
          expect(refused.status).toBe(400);
        }
      });
    });

    describe('of the server', () => {
      const trial = () => path.join(home, 'server-trial.json');
      afterEach(() => vi.unstubAllEnvs());

      it('are proposed, to be tried after a restart', async () => {
        const answer = await patch({ server: { port: 5400 } });
        expect(answer.status).toBe(200);
        const view = await answer.json();
        expect(view.restart.keys).toEqual(['server']);
        expect(view.serverTrial).toBeUndefined();
        expect(JSON.parse(fs.readFileSync(trial(), 'utf8'))).toMatchObject({
          proposed: { port: 5400 },
        });
        expect((await patch({ server: { port: null } })).status).toBe(200);
        expect(fs.existsSync(trial())).toBe(false);
      });

      it.each([
        ['host without encryption', { host: '0.0.0.0' }],
        ['tls without its files', { tls: { cert: 'no.pem', key: 'no.key' } }],
        ['trusted_proxy that is no address', { trusted_proxy: 'proxy' }],
        // The daemon removes the socket it finds there
        ['socket elsewhere', { socket: '/run/docker.sock' }],
      ])('refuse a %s', async (_what, server) => {
        const before = fs.readFileSync(config.paths.configFile, 'utf8');
        expect((await patch({ server })).status).toBe(400);
        expect(fs.readFileSync(config.paths.configFile, 'utf8')).toBe(before);
        expect(fs.existsSync(trial())).toBe(false);
      });

      it('refuse a port that AI_OFFICE_PORT overrides', async () => {
        vi.stubEnv('AI_OFFICE_PORT', '5999');
        const answer = await patch({ server: { port: 5400 } });
        expect(answer.status).toBe(400);
        expect(await answer.text()).toContain('AI_OFFICE_PORT=5999');
      });

      it('ask first when they let others in', async () => {
        const answer = await patch({
          server: {
            host: '0.0.0.0',
            tls: 'self-signed',
            trusted_proxy: '10.0.0.2',
            cors_origins: ['https://app.example'],
            allowed_hosts: ['office.example'],
            socket: true,
          },
        });
        expect(answer.status).toBe(409);
        const { error } = await answer.json();
        expect(error.details.map((d: any) => d.path)).toEqual([
          'server.host',
          'server.trusted_proxy',
          'server.cors_origins',
          'server.allowed_hosts',
          'server.socket',
        ]);
        expect(fs.existsSync(trial())).toBe(false);
      });

      it('have nothing to keep or undo without a trial', async () => {
        for (const what of ['keep', 'undo']) {
          const answer = await api(`/api/v1/settings/server/${what}`, {
            method: 'POST',
          });
          expect(answer.status).toBe(409);
        }
      });
    });

    it('keeps the log out of projects and other folders', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-logs-'));
      const root = path.join(dir, 'project');
      fs.mkdirSync(root);
      vi.spyOn(app.office, 'listProjects').mockReturnValue([
        { rootDirectory: root } as any,
      ]);
      fs.symlinkSync(root, path.join(dir, 'link'));
      const status = async (log_directory: string) =>
        (await patch({ log_directory })).status;
      try {
        expect(await status(dir)).toBe(400);
        expect(await status(path.join(root, 'log'))).toBe(400);
        expect(await status(path.join(dir, 'link', 'log'))).toBe(400);
        expect(await status('log')).toBe(400);
        expect(await status(config.paths.configFile)).toBe(400);
        expect(await status(config.paths.configDir)).toBe(400);
        const logs = path.join(dir, 'logs');
        expect(await status(logs)).toBe(200);
        // Made at once, so it is known to work before the restart
        expect(fs.readdirSync(logs)).toEqual([]);
        // A project can't take it in before the restart either
        const taken = await api('/api/v1/projects', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ description: 'x', rootDirectory: dir }),
        });
        expect(taken.status).toBe(400);
        expect(JSON.stringify(await taken.json())).toContain('data folder');
        expect(await status('/proc/nowhere/log')).toBe(400);
        fs.writeFileSync(path.join(logs, 'office-2026-01-01.log'), '');
        expect(await status('~/.ai-office/log')).toBe(200);
        expect(await status(logs)).toBe(200);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it("offers the models in the home's own folder, and no others", async () => {
      const model = (...at: string[]) => {
        const folder = path.join(home, 'models', ...at);
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, 'config.json'), '{}');
        return folder;
      };
      model('mine');
      const linked = model('BAAI', 'bge-small');
      fs.mkdirSync(path.join(home, 'models', 'empty'));
      fs.symlinkSync(linked, path.join(home, 'models', 'link'));

      const shown = await (await api('/api/v1/settings')).json();
      expect(shown.localModels).toEqual([
        '~/.ai-office/models/BAAI/bge-small',
        '~/.ai-office/models/mine',
      ]);
      const use = async (embedding_model: string) =>
        (await patch({ embedding_model })).status;
      expect(await use('~/.ai-office/models/mine')).toBe(200);
      expect(await use('~/.ai-office/models/link')).toBe(400);
      expect(await use('~/.ai-office/models/../config')).toBe(400);
    });

    it('edits the names of workers, for the next ones hired', async () => {
      const put = (names: unknown) =>
        api('/api/v1/settings/names', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ names }),
        });
      const shown = await (await api('/api/v1/settings/names')).json();
      expect(shown.names.length).toBeGreaterThan(1);
      for (const wrong of [[], [''], ['Ann', 'ann'], ['A\nB'], ['A\u202eB']]) {
        expect((await put(wrong)).status).toBe(400);
      }
      expect(await (await put(['Zoë', ' Ann Lee '])).json()).toEqual({
        names: ['Zoë', 'Ann Lee'],
      });
      expect(fs.readFileSync(config.paths.namesFile, 'utf8')).toBe(
        'Zoë\nAnn Lee\n'
      );
      const { nameAllocator } = (app.ceo as any).context;
      expect(nameAllocator.allocate()).toBe('Zoë');
    });

    it('refuses to change a file that is not valid YAML', async () => {
      fs.writeFileSync(config.paths.configFile, 'scheduler: [broken');

      const response = await patch({ max_total_workers: 3 });

      expect(response.status).toBe(409);
      expect(JSON.stringify(await response.json())).toContain('config.yaml');
      expect(fs.readFileSync(config.paths.configFile, 'utf8')).toBe(
        'scheduler: [broken'
      );
    });

    it('takes back an unchanged file-only value, as GET shows it', async () => {
      const shown = await (await api('/api/v1/settings')).json();

      const response = await patch({
        server: shown.settings.server,
        execution: shown.settings.execution,
        max_total_workers: 7,
      });

      expect(response.status).toBe(200);
      expect(config.global.max_total_workers).toBe(7);
      // The defaults it was shown are not written into the file
      const text = fs.readFileSync(config.paths.configFile, 'utf8');
      expect(text).not.toMatch(/^server:/m);
      expect(text).not.toMatch(/^\s*memory_mb/m);
    });

    it('removes one entry of a record with null', async () => {
      edit(config.paths.configFile, d => {
        d.default_position_variables = {
          coder: { language: 'Go' },
          writer: { tone: 'dry' },
        };
      });
      await soon(async () =>
        expect(config.global.default_position_variables).toHaveProperty(
          'writer'
        )
      );

      const response = await patch({
        default_position_variables: { writer: null },
      });

      expect(response.status).toBe(200);
      expect(config.global.default_position_variables).toEqual({
        coder: { language: 'Go' },
      });
    });

    it("hides the sandbox's environment values", async () => {
      edit(config.paths.configFile, d => {
        d.execution = { env: { TOKEN: 'secret' } };
      });
      let shown: any;
      await soon(async () => {
        shown = await (await api('/api/v1/settings')).json();
        expect(shown.settings.execution.env).toEqual({ TOKEN: '[hidden]' });
      });

      // Sent back as shown, the hidden value stays as it is
      const response = await patch({
        execution: shown.settings.execution,
        max_total_workers: 6,
      });
      expect(response.status).toBe(200);
      expect(fs.readFileSync(config.paths.configFile, 'utf8')).toContain(
        'TOKEN: secret'
      );
    });

    it('refuses a change made against an older version', async () => {
      const etag = (await api('/api/v1/settings')).headers.get('etag')!;

      expect(
        (await patch({ max_total_workers: 5 }, { 'if-match': etag })).status
      ).toBe(200);
      expect(
        (await patch({ max_total_workers: 6 }, { 'if-match': etag })).status
      ).toBe(412);
      expect(config.global.max_total_workers).toBe(5);
    });
  });
});

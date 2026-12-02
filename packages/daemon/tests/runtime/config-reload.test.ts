import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'yaml';
import { loadOfficeConfig, OfficeConfig } from '@ai-office/core/config';
import { createOffice, OfficeApp } from '../../src/composition';
import { officeHeaders } from '../../../../tests/helpers/auth';
import { OfficeDatabase } from '../../src/store/office-database';
import { ExecutionService } from '../../src/runtime/execution/service';
import { stubEmbedder } from '../../../../tests/helpers/office';

describe('hot reload', () => {
  let home: string;
  let config: OfficeConfig;
  let app: OfficeApp;

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-reload-'));
    fs.rmSync(home, { recursive: true });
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

  it('keeps the running config when a file is invalid, and says so', async () => {
    const before = config.backends.ids();

    fs.writeFileSync(config.paths.backendsFile, 'backends: [broken');

    await soon(async () =>
      expect(await inbox()).toContain('Invalid backends.yaml')
    );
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
    expect((await list()).map(p => p.id)).toContain('poet');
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
});

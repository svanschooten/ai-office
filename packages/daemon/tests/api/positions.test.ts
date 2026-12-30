import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { TemplateRegistry } from '@svanschooten/ai-office-core/config/template-registry';
import { TOOL_IDS } from '@svanschooten/ai-office-core/tool-catalog';
import { OwnNetwork } from '../../src/runtime/execution/own-network';
import { HttpServer } from '../../src/api/http-server';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

const template = (extra = '', name = 'Writer') => `id: writer
name: ${name}
system_prompt: |
  You are {{name}}, and you do careful work for project {{project}} every day.
${extra}`;

describe('/api/v1/positions', () => {
  const cleanup: Array<() => Promise<unknown> | void> = [];
  afterEach(async () => {
    for (const done of cleanup.splice(0).reverse()) await done();
  });

  const serve = async (ownNetwork = new OwnNetwork()) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'positions-'));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const folders = {
      builtin: path.join(dir, 'builtin'),
      user: path.join(dir, 'user'),
    };
    fs.mkdirSync(folders.builtin);
    fs.writeFileSync(path.join(folders.builtin, 'writer.yaml'), template());
    const templates = new TemplateRegistry(folders);
    cleanup.push(() => templates.close());
    const { auth, token } = await testAuth();
    const headers = {
      ...bearer(await token()),
      'content-type': 'application/json',
    };
    const app = new HttpServer(
      testApiDeps({
        auth,
        templates,
        ceo: { ownNetwork } as never,
        events: { emit: vi.fn().mockResolvedValue(undefined) } as never,
      })
    ).getApp();
    const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    cleanup.push(() => new Promise(resolve => server.close(resolve)));
    const { port } = server.address() as AddressInfo;
    return async (method: string, at: string, yaml?: string) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1${at}`, {
        method,
        headers,
        ...(yaml === undefined ? {} : { body: JSON.stringify({ yaml }) }),
      });
      return { status: res.status, body: await res.json() };
    };
  };

  it('gives and replaces a template as text', async () => {
    const call = await serve();
    const before = await call('GET', '/positions/writer');
    expect(before.body).toMatchObject({ level: 'builtin', yaml: template() });
    const mine = template('limits: { max_task_steps: 5 } # mine\n', 'Mine');
    const saved = await call('PUT', '/positions/writer', mine);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      level: 'user',
      yaml: mine,
      config: { name: 'Mine', limits: { max_task_steps: 5 } },
    });
  });

  it.each([
    ['PUT', '/positions/writer'],
    ['POST', '/positions'],
  ])('says which fields are wrong on %s %s', async (method, at) => {
    const call = await serve();
    const wrong = async (yaml: string) => {
      const { status, body } = await call(method, at, yaml);
      expect(status).toBe(400);
      expect(body.error.code).toBe('validation_error');
      return body.error.details?.map((d: { path: string }) => d.path);
    };
    const checks = 'checks:\n  - id: Tests\n    command: npm test\n';
    expect(await wrong(template(checks, 'x'.repeat(51)))).toEqual([
      'name',
      'checks.0.id',
    ]);
    expect(await wrong(template('tools: { allowed: [task_create] }'))).toEqual([
      'tools.allowed',
    ]);
    expect(await wrong(template().replace('{{name}}', '{{#name}}'))).toEqual([
      'system_prompt',
    ]);
    expect(await wrong('id: [')).toBeUndefined();
  });

  it('asks for a yes before a position reaches the own network', async () => {
    const call = await serve();
    const own = template('execution: { network: own_network }\n');
    const refused = await call('PUT', '/positions/writer', own);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('confirmation_required');
    expect(refused.body.error.details[0].message).toContain('router');
    expect((await call('GET', '/positions/writer')).body.level).toBe('builtin');

    const at = '/positions/writer?confirm=execution.network';
    const saved = await call('PUT', at, own);
    expect(saved.status).toBe(200);
    expect(saved.body.ownNetworkWaits).toBeUndefined();
    // What replaces it keeps the yes
    const later = `${own}limits: { max_task_steps: 5 }\n`;
    expect((await call('PUT', '/positions/writer', later)).status).toBe(200);
    // The internet only needs none
    const internet = own.replace('own_network', 'egress');
    expect((await call('PUT', '/positions/writer', internet)).status).toBe(200);
    expect((await call('PUT', '/positions/writer', own)).status).toBe(409);
  });

  it('takes a yes back, also for versions that workers still have', async () => {
    const ownNetwork = new OwnNetwork();
    const call = await serve(ownNetwork);
    const own = template('execution: { network: own_network }\n');
    const later = `${own}limits: { max_task_steps: 5 }\n`;
    const at = '/positions/writer?confirm=execution.network';
    const first = await call('PUT', at, own);
    const second = await call('PUT', at, later);
    const versions = [first.body.version, second.body.version];
    expect(versions.map(v => ownNetwork.has(v))).toEqual([true, true]);

    const answer = await call('DELETE', '/positions/writer/own-network');
    expect(answer.body.ownNetworkWaits).toBe(true);
    expect(versions.map(v => ownNetwork.has(v))).toEqual([false, false]);
    // Saving it once more asks again
    expect((await call('PUT', '/positions/writer', own)).status).toBe(409);
  });

  it('keeps the id of a template', async () => {
    const call = await serve();
    const other = template().replace('id: writer', 'id: poet');
    const { status, body } = await call('PUT', '/positions/writer', other);
    expect(status).toBe(400);
    expect(body.error.details).toEqual([
      { path: 'id', message: 'its id must be "writer"' },
    ]);
  });

  it('describes a template, so that a form can be built from it', async () => {
    const call = await serve();
    const { body } = await call('GET', '/openapi.json');
    const { properties } = body.components.schemas.PositionTemplate;
    expect(properties.default_model).toMatchObject({
      'x-pick': 'model',
      'x-backend': 'default_backend',
    });
    const options = properties.tools.properties.allowed['x-options'];
    expect(options.map((o: { value: string }) => o.value)).toEqual(TOOL_IDS);
    expect(options[0].description).toBeTruthy();
  });
});

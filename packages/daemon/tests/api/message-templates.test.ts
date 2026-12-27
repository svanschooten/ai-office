import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { HttpServer } from '../../src/api/http-server';
import { MessageTemplates } from '@svanschooten/ai-office-core/config/message-templates';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

describe('/api/v1/message-templates', () => {
  const cleanup: Array<() => Promise<unknown> | void> = [];
  afterEach(async () => {
    for (const done of cleanup.splice(0)) await done();
  });

  const serve = async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'message-templates-'));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const templates = new MessageTemplates(dir);
    const emit = vi.fn().mockResolvedValue(undefined);
    const { auth, token } = await testAuth();
    const headers = {
      ...bearer(await token()),
      'content-type': 'application/json',
    };
    const app = new HttpServer(
      testApiDeps({
        auth,
        daemon: { stop: vi.fn() },
        office: {} as never,
        ceo: {} as never,
        messageTemplates: templates,
        events: { emit } as never,
      })
    ).getApp();
    const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    cleanup.push(() => new Promise(resolve => server.close(resolve)));
    const { port } = server.address() as AddressInfo;
    const call = (method: string, at: string, body?: unknown) =>
      fetch(`http://127.0.0.1:${port}/api/v1/message-templates${at}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    return { dir, templates, emit, call };
  };

  it('lists the templates the office sends, all shipped at first', async () => {
    const api = await serve();
    const res = await api.call('GET', '');
    expect(res.status).toBe(200);
    const { items, invalid } = await res.json();
    expect(invalid).toEqual([]);
    expect(items.map((t: { id: string }) => t.id)).toContain('status_report');
    expect(items.every((t: { level: string }) => t.level === 'builtin')).toBe(
      true
    );
    const report = await (await api.call('GET', '/status_report')).json();
    expect(report).toMatchObject({
      id: 'status_report',
      level: 'builtin',
      required: ['status', 'done', 'next', 'blockers', 'risks'],
    });
    expect(report.source).toBe(report.builtin);
  });

  it('saves your version, uses it, and goes back to the shipped one', async () => {
    const api = await serve();
    const source = '# Escalated\n{{title}}\n\n{{details}}\n';
    const saved = await api.call('PUT', '/escalation', { source });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ level: 'user', source });
    expect(fs.readFileSync(path.join(api.dir, 'escalation.md'), 'utf8')).toBe(
      source
    );
    expect(
      api.templates.render('escalation', { title: 'T', details: 'D' })
    ).toBe('# Escalated\nT\n\nD');
    expect(api.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'config.updated',
        data: {
          file: 'templates/messages/escalation.md',
          key: 'escalation',
          action: 'update',
        },
      })
    );

    const reset = await api.call('DELETE', '/escalation');
    expect(await reset.json()).toMatchObject({ level: 'builtin' });
    expect(fs.existsSync(path.join(api.dir, 'escalation.md'))).toBe(false);
  });

  it('refuses a template without its required fields, or an unknown one', async () => {
    const api = await serve();
    const missing = await api.call('PUT', '/escalation', {
      source: 'Only {{title}}',
    });
    expect(missing.status).toBe(400);
    expect(JSON.stringify(await missing.json())).toContain('{{details}}');
    expect(fs.existsSync(path.join(api.dir, 'escalation.md'))).toBe(false);

    expect((await api.call('GET', '/nothing')).status).toBe(404);
    expect((await api.call('PUT', '/nothing', { source: 'Hi' })).status).toBe(
      404
    );
  });
  it('removes a file of yours that never loaded, being invalid', async () => {
    const api = await serve();
    fs.writeFileSync(path.join(api.dir, 'escalation.md'), 'Only {{title}}');
    api.templates.refresh();
    const before = await (await api.call('GET', '')).json();
    expect(before.invalid).toHaveLength(1);

    const reset = await api.call('DELETE', '/escalation');
    expect(reset.status).toBe(200);
    expect(fs.existsSync(path.join(api.dir, 'escalation.md'))).toBe(false);
    const after = await (await api.call('GET', '')).json();
    expect(after.invalid).toEqual([]);
  });
});

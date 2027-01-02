/** A file that was sent comes back to those who may read its project, and as nothing a browser runs. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ATTACHMENTS_DIR } from '@svanschooten/ai-office-core/attachments';
import type { Scope } from '@svanschooten/ai-office-core/auth';
import { UnknownAddressError } from '@svanschooten/ai-office-core/errors';
import { HttpServer } from '../../src/api/http-server';
import { Attachments } from '../../src/runtime/attachments';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';
import { jpeg, png } from '../../../core/tests/attachment-images';

const real = fs.lstatSync;

describe('a file that was sent, given back', () => {
  let dir: string;
  let root: string;
  let server: http.Server;
  let url: string;
  let attachments: Attachments;
  let auth: Awaited<ReturnType<typeof testAuth>>;
  let asked: unknown[];

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-content-'));
    root = path.join(dir, 'project');
    fs.mkdirSync(root);
    auth = await testAuth();
    attachments = new Attachments(
      auth.database.attachments,
      path.join(dir, 'waiting')
    );
    asked = [];
    const ceo = {
      get attachments() {
        return attachments;
      },
      projects: {
        getProject: (id: string) => (id === 'p-1' ? { id } : undefined),
      },
      fileViewers: async (sent: { to?: string }) => {
        if (sent.to === 'worker:Zed') {
          throw new UnknownAddressError(sent.to, 'no such worker or position');
        }
        asked.push(sent);
        return [{ who: 'The CEO', model: 'm on b', sees: false }];
      },
    };
    const workers = [
      { id: 'w-1', currentProject: 'p-1', config: { name: 'Ada' } },
      { id: 'w-2', currentProject: 'p-2', config: { name: 'Cy' } },
    ];
    const office = {
      getDatabase: () => ({ workers: { listActive: async () => workers } }),
    };
    const app = new HttpServer(
      testApiDeps({
        auth: auth.auth,
        ceo: ceo as never,
        office: office as never,
      })
    ).getApp();
    server = app.listen(0);
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    server.close();
    await auth.database.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Upload and send one to the project `p-1`. */
  async function sent(name: string, bytes: Buffer) {
    const { id } = await attachments.upload(name, bytes, 'me');
    await attachments.send([id], 'me', async attach => attach!('p-1', root));
    return id;
  }

  const get = async (
    route: string,
    scopes: readonly Scope[] = ['read'],
    projects?: string[]
  ) => {
    const { secret } = await auth.auth.tokens.create({
      name: 't',
      scopes: [...scopes],
      ...(projects === undefined ? {} : { projects }),
    });
    return fetch(`${url}${route}`, { headers: bearer(secret) });
  };
  const content = (id: string, extra = '') =>
    `/projects/p-1/attachments/${id}/content${extra}`;

  it('is given to those who may read the project, and to nobody else', async () => {
    const id = await sent('a.txt', Buffer.from('hello'));
    expect((await get(content(id))).status).toBe(200);
    expect((await get(content(id), ['read'], ['p-1'])).status).toBe(200);
    expect((await get(content(id), ['read'], ['p-2'])).status).toBe(403);
    expect((await get(content(id), ['interact'])).status).toBe(403);
    expect((await fetch(`${url}${content(id)}`)).status).toBe(401);
    // Through another project, also one the token may read
    expect((await get(`/projects/p-2/attachments/${id}/content`)).status).toBe(
      404
    );
    const waiting = await attachments.upload('w.txt', Buffer.from('x'), 'me');
    expect((await get(content(waiting.id))).status).toBe(404);
  });

  it('is saved, never run: its type from its bytes, no sniffing, not cached', async () => {
    const id = await sent(
      "it's é (1); 100%.svg",
      Buffer.from('a <script>alert(1)</script>')
    );
    const answer = await get(content(id));
    expect(await answer.text()).toBe('a <script>alert(1)</script>');
    expect(answer.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8'
    );
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
    expect(answer.headers.get('content-security-policy')).toBe(
      "default-src 'none'; sandbox"
    );
    expect(answer.headers.get('content-disposition')).toBe(
      `attachment; filename="it's _ (1)_ 100_.svg.txt"; ` +
        "filename*=UTF-8''it%27s%20%C3%A9%20%281%29%3B%20100%25.svg.txt"
    );

    const picture = await sent('looks-like.txt', png());
    expect((await get(content(picture))).headers.get('content-type')).toBe(
      'image/png'
    );
  });

  it('gives only what the office checked, not what was put in its place', async () => {
    const id = await sent('a.txt', Buffer.from('hello'));
    const file = path.join(root, ATTACHMENTS_DIR, 'a.txt');
    // Another size
    fs.writeFileSync(file, 'hello, more');
    expect((await get(content(id))).status).toBe(404);
    // Another kind, of the same size
    fs.writeFileSync(file, '<svg>');
    expect((await get(content(id))).status).toBe(404);
    // A link
    fs.rmSync(file);
    fs.writeFileSync(path.join(dir, 'secret'), 'hello');
    fs.symlinkSync(path.join(dir, 'secret'), file);
    expect((await get(content(id))).status).toBe(404);
    // A link put there between the look and the opening
    fs.rmSync(file);
    fs.writeFileSync(file, 'hello');
    expect((await get(content(id))).status).toBe(200);
    const swap = vi.spyOn(fs.default, 'lstatSync').mockImplementation(((
      ...args: Parameters<typeof fs.lstatSync>
    ) => {
      const stats = real(...args);
      if (args[0] === file) {
        fs.unlinkSync(file);
        fs.symlinkSync(path.join(dir, 'secret'), file);
      }
      return stats;
    }) as typeof fs.lstatSync);
    syncBuiltinESMExports();
    try {
      expect((await get(content(id))).status).toBe(404);
      expect(fs.readlinkSync(file)).toContain('secret');
    } finally {
      swap.mockRestore();
      syncBuiltinESMExports();
    }
  });

  it('gives the smaller copy of a photo where there is one', async () => {
    // The office's own copy, whatever makes it
    attachments = new Attachments(
      auth.database.attachments,
      path.join(dir, 'waiting'),
      async () => jpeg({ width: 2000, height: 22 })
    );
    const id = await sent('wide.jpg', jpeg({ width: 9000, height: 100 }));
    const bytes = async (extra: string) =>
      Buffer.from(await (await get(content(id, extra))).arrayBuffer()).toString(
        'base64'
      );
    const kept = (name: string) =>
      fs.readFileSync(path.join(root, ATTACHMENTS_DIR, name), 'base64');
    const copy = fs
      .readdirSync(path.join(root, ATTACHMENTS_DIR))
      .find(name => name.includes('.small.'))!;
    expect(await bytes('?small=true')).toBe(kept(copy));
    expect(await bytes('')).toBe(kept('wide.jpg'));
  });

  it('says which models get what is sent, to those who may send', async () => {
    const route = '/uploads/models?for=job&project=p-1';
    expect((await get(route)).status).toBe(403);
    expect((await get(route, ['interact'], ['p-2'])).status).toBe(403);
    const answer = await get(route, ['interact']);
    expect(await answer.json()).toEqual({
      items: [{ who: 'The CEO', model: 'm on b', sees: false }],
    });
    expect(asked).toEqual([{ for: 'job', project: 'p-1' }]);
  });

  it('names who a message goes to, within what the token may see', async () => {
    const route = (to: string) =>
      `/uploads/models?for=message&project=p-1&to=${to}&intent=inform`;
    const limited = (to: string) => get(route(to), ['interact'], ['p-1']);
    expect((await limited('worker:Ada')).status).toBe(200);
    expect(asked).toEqual([
      { for: 'message', project: 'p-1', to: 'worker:Ada', intent: 'inform' },
    ]);
    // Of another project, or nobody: the same answer, which tells nothing
    expect((await limited('worker:Cy')).status).toBe(403);
    expect((await limited('worker:Zed')).status).toBe(403);
    expect((await limited('project:p-2')).status).toBe(403);
    expect((await get(route('nobody'), ['interact'])).status).toBe(400);
  });

  it('keeps no file for an address that reaches nobody', async () => {
    const { secret } = await auth.auth.tokens.create({
      name: 'u',
      scopes: ['interact'],
    });
    const upload = (to: string) =>
      fetch(`${url}/uploads?name=a.txt&for=message&project=p-1&to=${to}`, {
        method: 'POST',
        headers: {
          ...bearer(secret),
          'content-type': 'application/octet-stream',
        },
        body: 'hello',
      });
    const answer = await upload('worker:Zed');
    expect(answer.status).toBe(422);
    expect(await answer.text()).toContain('Cannot send to worker:Zed');
    expect(fs.existsSync(path.join(dir, 'waiting'))).toBe(false);
  });
});

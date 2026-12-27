import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import { HttpServer } from '../../src/api/http-server';
import { OfficeDatabase } from '../../src/store/office-database';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

describe('GET /api/v1/workers/{id}/history', () => {
  let dir: string;
  let database: OfficeDatabase;
  let close: () => Promise<unknown>;
  let get: (query: string) => Promise<Response>;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-'));
    database = new OfficeDatabase(path.join(dir, 'office.db'));
    await database.initializeSchema();
    const { auth, token } = await testAuth();
    const headers = bearer(await token());
    const worker = {
      id: 'w1',
      status: 'idle',
      config: { id: 'w1', name: 'Ada', position: 'coder' },
    };
    const app = new HttpServer(
      testApiDeps({
        auth,
        daemon: { stop: vi.fn() },
        office: {
          getDatabase: () => ({
            workers: { get: async () => worker },
            conversations: database.conversations,
          }),
        } as never,
        ceo: {} as never,
        backends: new BackendsStore({ backends: {} }),
      })
    ).getApp();
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    get = query =>
      fetch(`http://127.0.0.1:${port}/api/v1/workers/w1/history${query}`, {
        headers,
      });
    close = () => new Promise(resolve => server.close(resolve));
    for (const text of ['one', 'two', 'three']) {
      await database.conversations.append('w1', 'assistant', text);
    }
    await database.conversations.append('w2', 'assistant', 'not its own');
  });

  afterEach(async () => {
    await close();
    await database.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const contents = async (query: string) => {
    const { items, nextCursor } = (await (await get(query)).json()) as {
      items: Array<{ content: string }>;
      nextCursor?: string;
    };
    return { contents: items.map(i => i.content), more: nextCursor !== undefined };
  };

  it('gives the last entries, oldest first, as one page', async () => {
    expect(await contents('?last=2')).toEqual({
      contents: ['two', 'three'],
      more: false,
    });
    expect((await get('?last=0')).status).toBe(400);
    expect((await get('?last=501')).status).toBe(400);
  });

  it('pages from the start without it', async () => {
    expect(await contents('?limit=2')).toEqual({
      contents: ['one', 'two'],
      more: true,
    });
  });
});

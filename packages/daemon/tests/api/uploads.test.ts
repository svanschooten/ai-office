/** The limits and rights of uploads hold in the office, whoever calls. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { MAX_ATTACHMENT_BYTES } from '@svanschooten/ai-office-core/attachments';
import type { Scope } from '@svanschooten/ai-office-core/auth';
import { HttpServer } from '../../src/api/http-server';
import { Attachments } from '../../src/runtime/attachments';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

describe('uploading a file', () => {
  let dir: string;
  let server: http.Server;
  let url: string;
  let token: (scopes: readonly Scope[]) => Promise<string>;
  let close: () => Promise<void>;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-upload-'));
    const made = await testAuth();
    token = made.token;
    close = () => made.database.close();
    const ceo = {
      attachments: new Attachments(made.database.attachments, dir),
    };
    const app = new HttpServer(
      testApiDeps({ auth: made.auth, ceo: ceo as never })
    ).getApp();
    server = app.listen(0);
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    server.close();
    await close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const post = async (
    query: string,
    body: string | Buffer,
    scopes: readonly Scope[] = ['interact'],
    type = 'application/octet-stream'
  ) =>
    fetch(`${url}/uploads?${query}`, {
      method: 'POST',
      headers: { ...bearer(await token(scopes)), 'content-type': type },
      body,
    });

  it('needs the right that what it is sent with needs', async () => {
    expect((await post('name=a.txt&for=answer', 'x')).status).toBe(201);
    expect((await post('name=a.txt&for=answer', 'x', ['read'])).status).toBe(
      403
    );
    for (const sent of ['project', 'job', 'change']) {
      expect((await post(`name=a.txt&for=${sent}`, 'x')).status).toBe(403);
      expect(
        (await post(`name=a.txt&for=${sent}`, 'x', ['approve'])).status
      ).toBe(403);
    }
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });

  it('takes no more than 10 MB, said in advance or not', async () => {
    const large = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 'a');
    expect((await post('name=a.txt&for=answer', large)).status).toBe(413);

    // Without a length, in parts, as a stream comes
    const secret = await token(['interact']);
    const status = await new Promise<number>((resolve, reject) => {
      const request = http.request(
        `${url}/uploads?name=a.txt&for=answer`,
        {
          method: 'POST',
          headers: {
            ...bearer(secret),
            'content-type': 'application/octet-stream',
          },
        },
        response => {
          resolve(response.statusCode!);
          response.resume();
        }
      );
      request.on('error', reject);
      const part = Buffer.alloc(1024 * 1024, 'a');
      for (let i = 0; i < 11; i++) request.write(part);
      request.end();
    });
    expect(status).toBe(413);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('takes the bytes only, not packed, with a name that is no path', async () => {
    expect(
      (await post('name=a.txt&for=answer', '{}', ['interact'], 'text/plain'))
        .status
    ).toBe(415);
    const packed = await fetch(`${url}/uploads?name=a.txt&for=answer`, {
      method: 'POST',
      headers: {
        ...bearer(await token(['interact'])),
        'content-type': 'application/octet-stream',
        'content-encoding': 'gzip',
      },
      body: 'x',
    });
    expect(packed.status).toBe(400);
    for (const name of ['..%2Fa', '%2Fetc%2Fpasswd', '.env', 'a%00']) {
      expect((await post(`name=${name}&for=answer`, 'x')).status).toBe(400);
    }
    expect(fs.existsSync(dir) ? fs.readdirSync(dir) : []).toEqual([]);
  });
});

/** HTTPS and remote mode (ticket 053). */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as http from 'http';
import * as https from 'https';
import { EventEmitter } from 'events';
import * as yaml from 'yaml';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { createOffice, OfficeApp } from '../../src/composition';
import { ApiClient } from '@svanschooten/ai-office-cli/api/client';
import { HttpServer, HttpServerOptions } from '../../src/api/http-server';
import { assertSafeBinding } from '../../src/api/remote';
import { proxyOnly } from '../../src/api/security';
import { resolveTarget } from '@svanschooten/ai-office-cli/api/target';
import { loadTls } from '../../src/api/tls';
import { waitForStart } from '@svanschooten/ai-office-cli/commands/office';
import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import { ContextStore } from '@svanschooten/ai-office-core/contexts';
import {
  readEndpoint,
  writeEndpoint,
} from '@svanschooten/ai-office-core/endpoint';
import { OfficeDatabase } from '../../src/store/office-database';
import { ExecutionService } from '../../src/runtime/execution/service';
import { stubEmbedder } from '../../../../tests/helpers/office';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';
import { officeFrom08 } from '../../../../tests/helpers/office-08';

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-remote-'));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

const FINGERPRINT = Array.from({ length: 32 }, () => 'AB').join(':');

describe('remote mode', () => {
  const none = async () => false;
  const some = async () => true;
  const exposed = { host: '0.0.0.0', trustedProxy: [] };

  it('needs encryption and a token to listen beyond this machine', async () => {
    for (const host of ['127.0.0.1', 'localhost', '::1']) {
      await assertSafeBinding({ host, trustedProxy: [] }, none);
    }
    await expect(assertSafeBinding(exposed, some)).rejects.toThrow(
      /server\.tls.*server\.trusted_proxy/
    );
    for (const secured of [
      { ...exposed, tls: 'self-signed' },
      { ...exposed, trustedProxy: ['10.0.0.2'] },
    ]) {
      await expect(assertSafeBinding(secured, none)).rejects.toThrow(
        'ai-office token create'
      );
      await assertSafeBinding(secured, some);
    }
  });

  it('does not count the token of the local CLI', async () => {
    const { auth, database } = await testAuth();
    await auth.tokens.bootstrap(path.join(home, 'credentials'));
    expect(await auth.tokens.hasClientToken()).toBe(false);
    const own = await auth.tokens.create({ name: 'n', scopes: ['read'] });
    expect(await auth.tokens.hasClientToken()).toBe(true);
    await auth.tokens.revoke(own.id);
    expect(await auth.tokens.hasClientToken()).toBe(false);
    await database.close();
  });

  it('lets only the proxy and this machine speak plain HTTP', () => {
    const gate = proxyOnly(address => address === '10.0.0.2');
    const from = (remoteAddress: string | undefined) => {
      const next = vi.fn();
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
      gate({ socket: { remoteAddress } } as never, res as never, next);
      return next.mock.calls.length === 1;
    };
    expect(from('10.0.0.2')).toBe(true);
    expect(from('127.0.0.1')).toBe(true);
    expect(from('::ffff:127.0.0.1')).toBe(true);
    expect(from(undefined)).toBe(true);
    expect(from('10.0.0.3')).toBe(false);
  });
});

describe('the certificate', () => {
  it('is made once, for the names given, and kept', async () => {
    const first = await loadTls('self-signed', home, [
      'office.lan',
      '10.1.2.3',
    ]);
    const key = path.join(home, 'tls', 'self-signed.key');
    expect(fs.statSync(key).mode & 0o777).toBe(0o600);
    expect(first.cert).toContain('BEGIN CERTIFICATE');
    const { X509Certificate } = await import('crypto');
    const names = new X509Certificate(first.cert).subjectAltName;
    expect(names).toContain('DNS:office.lan');
    expect(names).toContain('IP Address:10.1.2.3');
    expect((await loadTls('self-signed', home)).fingerprint).toBe(
      first.fingerprint
    );
  });

  it('says which file can not be used', async () => {
    const files = { cert: path.join(home, 'no.crt'), key: 'no.key' };
    await expect(loadTls(files, home)).rejects.toThrow(files.cert);
  });
});

describe('an office others can reach', () => {
  let config: OfficeConfig;
  let app: OfficeApp | undefined;

  const configure = (server: Record<string, unknown>) => {
    officeFrom08(home);
    const first = loadOfficeConfig({ home, env: {} });
    const data = yaml.parse(fs.readFileSync(first.paths.configFile, 'utf8'));
    data.server = server;
    fs.writeFileSync(first.paths.configFile, yaml.stringify(data));
    config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
  };
  const office = (database = new OfficeDatabase(config.paths.officeDb)) =>
    createOffice(config, {
      database,
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
    });

  afterEach(async () => {
    await app?.stop();
    app = undefined;
  });

  it('does not start without TLS', async () => {
    configure({ host: '0.0.0.0' });
    // Believing a local web server's forwarded address encrypts nothing
    expect(config.server.forwardedBy).toEqual(['loopback']);
    expect(config.server.trustedProxy).toEqual([]);
    app = office();
    await expect(app.start()).rejects.toThrow('nothing encrypts');
    expect(app.ceo.getStatus().isActive).toBe(false);
    expect(readEndpoint(home)).toBeUndefined();
  });

  it('believes the forwarded address of this machine, unless told not to', () => {
    configure({});
    expect(config.server.forwardedBy).toEqual(['loopback']);
    configure({ trusted_proxy: false });
    expect(config.server.forwardedBy).toEqual([]);
    configure({ trusted_proxy: '10.0.0.2' });
    expect(config.server.forwardedBy).toEqual(['10.0.0.2']);
  });

  it('is managed over HTTPS with its certificate pinned', async () => {
    configure({ host: '0.0.0.0', tls: 'self-signed' });
    const database = new OfficeDatabase(config.paths.officeDb);
    await database.initializeSchema();
    const { auth } = await testAuth(database);
    const { secret } = await auth.tokens.create({
      name: 'laptop',
      scopes: ['read', 'approve'],
    });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-site-'));
    config.server.workspaceRoots = [root];
    app = office(database);
    await app.start();

    const endpoint = readEndpoint(home)!;
    expect(endpoint.url).toMatch(/^https:\/\/127\.0\.0\.1:\d+$/);
    const { port } = new URL(endpoint.url);

    // Another machine's home, with a context for this one
    const elsewhere = path.join(home, 'laptop');
    new ContextStore(elsewhere).add('office', {
      url: `https://localhost:${port}`,
      token: secret,
      fingerprint: endpoint.fingerprint,
    });
    const remote = new ApiClient({ home: elsewhere });
    expect(await remote.getProjects()).toEqual({ items: [] });
    const { projectId } = await remote.postProjects({
      description: 'A site',
      rootDirectory: root,
    });
    expect((await remote.postProjectsByIdPause(projectId)).status).toBe(
      'paused'
    );

    // The CLI of the machine itself finds it without being told
    const local = new ApiClient({ home });
    expect((await local.getHealth()).status).toBe('ok');
    expect((await local.getTokens()).items.map(t => t.name).sort()).toEqual([
      'bootstrap',
      'laptop',
    ]);

    // Another certificate, or no pin for a self-signed one
    for (const fingerprint of [FINGERPRINT, undefined]) {
      const wrong = new ApiClient({
        url: endpoint.url,
        token: secret,
        fingerprint,
      });
      await expect(wrong.getProjects()).rejects.toThrow(
        fingerprint === undefined ? /self.signed/ : 'not the pinned one'
      );
    }

    await app.stop();
    expect(readEndpoint(home)).toBeUndefined();
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe('protections', () => {
  const serve = async (options: HttpServerOptions) => {
    const { auth, token } = await testAuth();
    const server = new HttpServer(
      testApiDeps({
        auth,
        daemon: { stop: async () => undefined },
        office: {} as never,
        ceo: { inbox: { listInbox: async () => [] } } as never,
        backends: new BackendsStore({ backends: {} }),
      }),
      { port: 0, ...options }
    );
    const tls = await loadTls('self-signed', home);
    return { server, token, tls, port: await server.listen(tls) };
  };

  const get = (
    port: number,
    route: string,
    headers: Record<string, string> = {},
    method = 'GET'
  ) =>
    new Promise<{ status: number; headers: Record<string, unknown> }>(
      (resolve, reject) => {
        https
          .request(
            {
              port,
              path: route,
              method,
              headers,
              rejectUnauthorized: false,
              agent: false,
            },
            res => {
              res.resume();
              resolve({ status: res.statusCode!, headers: res.headers });
            }
          )
          .on('error', reject)
          .end();
      }
    );

  it('sends security headers, with HSTS over TLS', async () => {
    const { server, port } = await serve({});
    const { headers } = await get(port, '/health');
    expect(headers['strict-transport-security']).toContain('max-age=');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-powered-by']).toBeUndefined();
    await server.close(0);

    const plain = new HttpServer(
      testApiDeps({
        auth: (await testAuth()).auth,
        daemon: { stop: async () => undefined },
        office: {} as never,
        ceo: {} as never,
        backends: new BackendsStore({ backends: {} }),
      }),
      { port: 0 }
    );
    const at = await plain.listen();
    const response = await fetch(`http://127.0.0.1:${at}/health`);
    expect(response.headers.get('strict-transport-security')).toBeNull();
    await plain.close(0);
  });

  it('sends HSTS on the word of a TLS proxy only, not of a local web server', async () => {
    const hsts = async (options: {
      trustedProxy?: string[];
      forwardedBy?: string[];
    }) => {
      const server = new HttpServer(
        testApiDeps({
          auth: (await testAuth()).auth,
          daemon: { stop: async () => undefined },
          office: {} as never,
          ceo: {} as never,
          backends: new BackendsStore({ backends: {} }),
        }),
        { port: 0, ...options }
      );
      const at = await server.listen();
      const response = await fetch(`http://127.0.0.1:${at}/health`, {
        headers: { 'x-forwarded-proto': 'https' },
      });
      await server.close(0);
      return response.headers.get('strict-transport-security');
    };
    expect(await hsts({ forwardedBy: ['loopback'] })).toBeNull();
    expect(await hsts({ trustedProxy: ['loopback'] })).toContain('max-age=');
  });

  it("takes the proxy's port in Host only from the proxy", async () => {
    const ask = async (
      trustedProxy: string[],
      forwardedBy?: string[] | undefined
    ) => {
      const server = new HttpServer(
        testApiDeps({
          auth: (await testAuth()).auth,
          daemon: { stop: async () => undefined },
          office: {} as never,
          ceo: {} as never,
          backends: new BackendsStore({ backends: {} }),
        }),
        {
          port: 0,
          allowedHosts: ['office.example.com'],
          trustedProxy,
          forwardedBy,
        }
      );
      const at = await server.listen();
      const status = await new Promise<number>((resolve, reject) => {
        http
          .get(
            {
              host: '127.0.0.1',
              port: at,
              path: '/health',
              headers: { host: 'office.example.com:8443' },
            },
            res => {
              res.resume();
              resolve(res.statusCode!);
            }
          )
          .on('error', reject);
      });
      await server.close(0);
      return status;
    };
    expect(await ask(['loopback'])).toBe(200);
    expect(await ask([])).toBe(421);
    // A local web server is no TLS proxy
    expect(await ask([], ['loopback'])).toBe(421);
  });

  it('counts failed sign-ins by the address a local web server forwards', async () => {
    const statuses = async (forwardedBy: string[] | undefined) => {
      const server = new HttpServer(
        testApiDeps({
          auth: (await testAuth()).auth,
          daemon: { stop: async () => undefined },
          office: {} as never,
          ceo: { inbox: { listInbox: async () => [] } } as never,
          backends: new BackendsStore({ backends: {} }),
        }),
        { port: 0, forwardedBy }
      );
      const at = await server.listen();
      const guess = async (from: string) =>
        (
          await fetch(`http://127.0.0.1:${at}/api/v1/inbox`, {
            headers: { ...bearer('aio_wrong'), 'x-forwarded-for': from },
          })
        ).status;
      for (let i = 0; i < 20; i++) await guess('10.0.0.1');
      const result = [await guess('10.0.0.1'), await guess('10.0.0.2')];
      await server.close(0);
      return result;
    };
    expect(await statuses(['loopback'])).toEqual([429, 401]);
    // Believing no one, both are this machine
    expect(await statuses(undefined)).toEqual([429, 429]);
  });

  it('answers pages of listed origins only', async () => {
    const origin = 'https://app.example';
    const { server, port } = await serve({ corsOrigins: [origin] });
    const preflight = (from: string) =>
      get(
        port,
        '/api/v1/inbox',
        { origin: from, 'access-control-request-method': 'GET' },
        'OPTIONS'
      );
    const allowed = await preflight(origin);
    expect(allowed.status).toBe(204);
    expect(allowed.headers['access-control-allow-origin']).toBe(origin);
    expect(allowed.headers['access-control-allow-headers']).toContain(
      'Authorization'
    );
    const other = await preflight('https://evil.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
    await server.close(0);
  });

  it('limits how often each token may ask', async () => {
    const { server, token, port } = await serve({ rateLimitPerMinute: 2 });
    const first = bearer(await token());
    const second = bearer(await token());
    const ask = async (headers: Record<string, string>) =>
      (await get(port, '/api/v1/inbox', headers)).status;
    expect(await ask(first)).toBe(200);
    expect(await ask(first)).toBe(200);
    expect(await ask(first)).toBe(429);
    expect(await ask(second)).toBe(200);
    await server.close(0);
  });
});

describe('which daemon the CLI talks to', () => {
  const own = () => {
    fs.writeFileSync(path.join(home, 'credentials'), 'aio_own\n');
    writeEndpoint(home, { url: 'http://127.0.0.1:6000', pid: 1 });
    return { home, credentialsFile: path.join(home, 'credentials') };
  };

  it('finds the daemon of this machine by its record', () => {
    expect(resolveTarget(own())).toMatchObject({
      port: 6000,
      token: 'aio_own',
      local: true,
    });
  });

  it('never sends the local token to another daemon', () => {
    const options = own();
    for (const url of ['https://office.example', 'http://10.0.0.5:5300']) {
      expect(resolveTarget({ ...options, url }).token).toBeUndefined();
    }
    expect(
      resolveTarget({ ...options, host: '10.0.0.5' }).token
    ).toBeUndefined();
    const store = new ContextStore(home);
    store.add('away', { url: 'https://office.example' });
    expect(resolveTarget(options)).toMatchObject({
      host: 'office.example',
      port: 443,
      token: undefined,
      local: false,
    });
    // Even one that looks local, such as a tunnel
    store.add('tunnel', { url: 'http://localhost:9000' }, true);
    expect(resolveTarget(options)).toMatchObject({
      token: undefined,
      local: false,
    });
  });

  it('ignores a record of an unencrypted address elsewhere', () => {
    const options = own();
    writeEndpoint(home, { url: 'http://10.0.0.5:5300', pid: 1 });
    expect(resolveTarget(options)).toMatchObject({
      host: '127.0.0.1',
      port: 5300,
    });
  });

  it('reads the contexts saved before cli.yaml', () => {
    fs.writeFileSync(
      path.join(home, 'contexts.yaml'),
      'current: old\ncontexts:\n  old:\n    url: http://old.example:1\n'
    );
    expect(resolveTarget({ home }).host).toBe('old.example');
    fs.writeFileSync(path.join(home, 'contexts.yaml'), 'bogus: 1\n');
    expect(() => resolveTarget({ home })).toThrow('contexts.yaml');
  });

  it('leaves no token behind in the file from before cli.yaml', () => {
    const former = path.join(home, 'contexts.yaml');
    fs.writeFileSync(
      former,
      'contexts:\n  old:\n    url: https://old.example\n    token: made-up\n'
    );
    new ContextStore(home).remove('old');
    expect(fs.existsSync(former)).toBe(false);
    expect(resolveTarget({ home }).local).toBe(true);
  });

  it('looks up a token that a context only refers to', () => {
    const file = path.join(home, 'token');
    fs.writeFileSync(file, 'from-file\n');
    const store = new ContextStore(home);
    store.add('f', { url: 'https://a.example', token_file: file }, true);
    expect(resolveTarget({ home }).token).toBe('from-file');
    expect(resolveTarget({ home, token: 'given' }).token).toBe('given');
    // The environment's token may be another daemon's
    expect(resolveTarget({ home, envToken: 'env' }).token).toBe('from-file');
    fs.rmSync(file);
    expect(() => resolveTarget({ home })).toThrow('missing or empty');
    expect(() =>
      store.add('both', {
        url: 'https://a.example',
        token: 't',
        token_env: 'T',
      })
    ).toThrow('more than one token');
  });

  it('prefers an address given, then the context', () => {
    const options = own();
    const store = new ContextStore(home);
    store.add('away', {
      url: 'https://office.example:7000',
      token: 'aio_away',
      fingerprint: `sha256:${FINGERPRINT.replaceAll(':', '').toLowerCase()}`,
    });
    expect(fs.statSync(store.file).mode & 0o777).toBe(0o600);
    expect(resolveTarget(options)).toMatchObject({
      port: 7000,
      token: 'aio_away',
      fingerprint: FINGERPRINT,
    });
    expect(
      resolveTarget({ ...options, url: 'https://other.example' })
    ).toMatchObject({ host: 'other.example', token: undefined });
    expect(resolveTarget({ ...options, context: 'local' }).port).toBe(6000);
    // The environment's token goes to this machine's daemon, not a context's
    expect(resolveTarget({ ...options, envToken: 'env' }).token).toBe(
      'aio_away'
    );
    expect(
      resolveTarget({ ...options, envToken: 'env', context: 'local' }).token
    ).toBe('env');
    store.use('local');
    expect(resolveTarget(options).port).toBe(6000);
  });

  it('stops rather than guess', () => {
    const store = new ContextStore(home);
    expect(() => store.use('nope')).toThrow('Context not found');
    expect(() => store.add('local', { url: 'https://x.example' })).toThrow();
    expect(() =>
      store.add('x', { url: 'http://x.example', fingerprint: FINGERPRINT })
    ).toThrow('https');
    fs.writeFileSync(store.file, 'current: gone\ncontexts: {}\n');
    expect(() => resolveTarget({ home })).toThrow('gone');
  });
});

describe('start', () => {
  const process = () => Object.assign(new EventEmitter(), { pid: 7 });
  const healthy = async () => true;
  const options = (waitMs = 2000) => ({ waitMs, pollMs: 5, healthy });
  const listening = (pid: number) =>
    writeEndpoint(home, { url: 'http://127.0.0.1:1', pid });

  it('waits until the new daemon listens and answers', async () => {
    listening(6);
    const daemon = process();
    setTimeout(() => listening(7), 30);
    let asked = 0;
    expect(
      await waitForStart(daemon, home, {
        ...options(),
        healthy: async () => ++asked > 2,
      })
    ).toBe('started');
    expect(asked).toBe(3);
  });

  it('notices a daemon that exits, or takes long', async () => {
    const daemon = process();
    setTimeout(() => daemon.emit('exit', 1), 10);
    expect(await waitForStart(daemon, home, options())).toBe('failed');
    expect(await waitForStart(process(), home, options(20))).toBe('timeout');
  });
});

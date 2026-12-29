import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  DEFAULT_WEB_POLICY,
  WebGuardError,
  WebPolicy,
  guardedFetch,
  readTextLimited,
} from '../../src/tools/web-guard';
import { isPrivateAddress } from '@svanschooten/ai-office-core/addresses';

const PUBLIC = [{ address: '93.184.216.34', family: 4 as const }];
const policy = (over: Partial<WebPolicy> = {}): WebPolicy => ({
  ...DEFAULT_WEB_POLICY,
  ...over,
});
const ok = () => new Response('hi', { status: 200 });

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '::ffff:0:7f00:1', // IPv4-translated loopback
    '::7f00:1', // IPv4-compatible loopback
    '64:ff9b::a9fe:a9fe', // NAT64 of the metadata IP
    '64:ff9b::10.0.0.1',
    '64:ff9b:1::1', // local-use NAT64
    '2002:7f00:1::', // 6to4 of loopback
    '2002:a9fe:a9fe::1', // 6to4 of the metadata IP
    '2001::1', // Teredo
    'fec0::1', // site-local
    '100::1', // discard
    '2001:db8::1',
    '192.0.2.1',
    '203.0.113.9',
    'not-an-ip',
  ])('blocks %s', ip => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each([
    '93.184.216.34',
    '8.8.8.8',
    '172.32.0.1',
    '2606:4700::1111',
    '64:ff9b::808:808', // NAT64 of a public address
    '2002:808:808::1', // 6to4 of a public address
    '::ffff:8.8.8.8',
  ])('allows %s', ip => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('guardedFetch', () => {
  it('rejects localhost and the daemon API', async () => {
    const fetchFn = vi.fn();
    await expect(
      guardedFetch('http://localhost:5300/office/status', {}, policy(), {
        resolver: async () => [{ address: '127.0.0.1', family: 4 }],
        fetch: fetchFn,
      })
    ).rejects.toThrow(WebGuardError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('rejects the metadata IP and IP literals without resolving', async () => {
    const resolver = vi.fn();
    for (const u of [
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/',
      'http://10.0.0.5/',
    ]) {
      await expect(
        guardedFetch(u, {}, policy(), { resolver, fetch: vi.fn() })
      ).rejects.toThrow(/private address/);
    }
    expect(resolver).not.toHaveBeenCalled();
  });

  it('rejects a host when any resolved address is private', async () => {
    await expect(
      guardedFetch('https://evil.test/', {}, policy(), {
        resolver: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '192.168.0.1', family: 4 },
        ],
        fetch: vi.fn(),
      })
    ).rejects.toThrow(/private address/);
  });

  it('only allows http and https', async () => {
    await expect(
      guardedFetch('file:///etc/passwd', {}, policy(), { fetch: vi.fn() })
    ).rejects.toThrow(/scheme/);
    await expect(
      guardedFetch('ftp://example.com/', {}, policy(), { fetch: vi.fn() })
    ).rejects.toThrow(/scheme/);
  });

  it('allows private hosts when allow_private is set', async () => {
    const fetchFn = vi.fn().mockResolvedValue(ok());
    await guardedFetch(
      'http://intranet.test/',
      {},
      policy({ allow_private: true }),
      {
        resolver: async () => [{ address: '10.0.0.7', family: 4 }],
        fetch: fetchFn,
      }
    );
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it('applies denylist and allowlist patterns', async () => {
    const deps = {
      resolver: async () => PUBLIC,
      fetch: vi.fn().mockResolvedValue(ok()),
    };
    await expect(
      guardedFetch(
        'https://a.bad.com/',
        {},
        policy({ denylist: ['*.bad.com'] }),
        deps
      )
    ).rejects.toThrow(/denylist/);
    await expect(
      guardedFetch(
        'https://other.com/',
        {},
        policy({ allowlist: ['good.com'] }),
        deps
      )
    ).rejects.toThrow(/allowlist/);
    await expect(
      guardedFetch(
        'https://good.com/',
        {},
        policy({ allowlist: ['good.com'] }),
        deps
      )
    ).resolves.toBeDefined();
  });

  it('rejects a redirect from a public URL to a private address', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest' },
      })
    );
    await expect(
      guardedFetch('https://public.test/', {}, policy(), {
        resolver: async () => PUBLIC,
        fetch: fetchFn,
      })
    ).rejects.toThrow(/private address/);
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it('follows safe redirects (relative too) and caps them', async () => {
    const redirect = (loc: string) =>
      new Response(null, { status: 301, headers: { location: loc } });
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(redirect('/next'))
      .mockResolvedValueOnce(ok());
    const res = await guardedFetch('https://public.test/', {}, policy(), {
      resolver: async () => PUBLIC,
      fetch: fetchFn,
    });
    expect(res.status).toBe(200);
    expect(fetchFn.mock.calls[1]![0]).toBe('https://public.test/next');

    const loop = vi.fn().mockImplementation(async () => redirect('/again'));
    await expect(
      guardedFetch('https://public.test/', {}, policy({ max_redirects: 2 }), {
        resolver: async () => PUBLIC,
        fetch: loop,
      })
    ).rejects.toThrow(/Too many redirects/);
    expect(loop).toHaveBeenCalledTimes(3);
  });

  it('never lets fetch follow redirects itself and pins the connection', async () => {
    const fetchFn = vi.fn().mockResolvedValue(ok());
    await guardedFetch('https://public.test/', {}, policy(), {
      resolver: async () => PUBLIC,
      fetch: fetchFn,
    });
    const init = fetchFn.mock.calls[0]![1];
    expect(init.redirect).toBe('manual');
    expect(init.dispatcher).toBeDefined();
  });
});

describe('readTextLimited', () => {
  it('reads small bodies', async () => {
    expect(await readTextLimited(new Response('hello'), 100)).toBe('hello');
  });

  it('rejects bodies over the limit', async () => {
    await expect(
      readTextLimited(new Response('x'.repeat(50)), 10)
    ).rejects.toThrow(/larger than/);
  });
});

describe('domain patterns', () => {
  const deps = () => ({
    resolver: async () => PUBLIC,
    fetch: vi.fn().mockResolvedValue(ok()),
  });

  it('ignores a trailing dot on the host and the pattern', async () => {
    for (const [url, pattern] of [
      ['http://example.com./', 'example.com'],
      ['http://EXAMPLE.com/', 'example.com.'],
      ['http://a.example.com./', '*.example.com'],
    ] as const) {
      await expect(
        guardedFetch(url, {}, policy({ denylist: [pattern] }), deps())
      ).rejects.toThrow(/denylist/);
    }
  });

  it('a wildcard pattern covers subdomains, not the apex', async () => {
    await expect(
      guardedFetch(
        'http://example.com/',
        {},
        policy({ allowlist: ['*.example.com'] }),
        deps()
      )
    ).rejects.toThrow(/allowlist/);
  });
});

describe('guardedFetch against a real server', () => {
  let server: http.Server;
  let port: number;
  // Every hostname resolves to the local test server; private is allowed
  const local = () => policy({ allow_private: true });
  const deps = {
    resolver: async () => [{ address: '127.0.0.1', family: 4 as const }],
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { location: '/ok' });
        res.end('moved');
      } else if (req.url === '/stall') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('partial'); // and never end
      } else if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        let sent = 0;
        const tick = () => {
          if (sent >= 20) return res.end();
          sent++;
          res.write('y'.repeat(10_000));
          setTimeout(tick, 5);
        };
        tick();
      } else {
        res.end(`hello ${req.headers.host}`);
      }
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>(r => server.close(() => r()));
  });

  // A name that rebinds answers the second lookup with another address
  it('connects to the address it checked, looking the name up once', async () => {
    const resolver = vi
      .fn()
      .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }])
      // Nothing listens there
      .mockResolvedValue([{ address: '127.0.0.2', family: 4 }]);
    const response = await guardedFetch(
      `http://rebinding.test:${port}/ok`,
      {},
      local(),
      { resolver }
    );
    expect(response.status).toBe(200);
    expect(resolver).toHaveBeenCalledTimes(1);
  });

  it('connects to the pinned address and follows redirects', async () => {
    const response = await guardedFetch(
      `http://pinned.test:${port}/redirect`,
      {},
      local(),
      deps
    );
    expect(response.status).toBe(200);
    expect(await readTextLimited(response, 1000)).toBe(
      `hello pinned.test:${port}`
    );
  });

  it('looks a name up by itself, and refuses one without an address', async () => {
    // The system's own lookup finds a loopback address
    await expect(
      guardedFetch(`http://localhost:${port}/ok`, {}, policy())
    ).rejects.toThrow(WebGuardError);
    await expect(
      guardedFetch('http://nowhere.test/', {}, policy(), {
        resolver: async () => [],
      })
    ).rejects.toThrow('Could not resolve nowhere.test');
  });

  it('blocks the server by default', async () => {
    await expect(
      guardedFetch(`http://127.0.0.1:${port}/ok`, {}, policy())
    ).rejects.toThrow(WebGuardError);
  });

  it('reads a slow, larger body completely', async () => {
    const response = await guardedFetch(
      `http://pinned.test:${port}/big`,
      {},
      local(),
      deps
    );
    const text = await readTextLimited(response, 1_000_000, 5000);
    expect(text.length).toBe(200_000);
  });

  it('times out a body that stalls', async () => {
    const response = await guardedFetch(
      `http://pinned.test:${port}/stall`,
      {},
      local(),
      deps
    );
    await expect(readTextLimited(response, 1000, 200)).rejects.toThrow(
      /not received within 200ms/
    );
  });
});

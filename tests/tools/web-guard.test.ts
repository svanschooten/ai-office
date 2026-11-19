import { describe, it, expect, vi } from 'vitest';
import {
  DEFAULT_WEB_POLICY,
  WebGuardError,
  WebPolicy,
  guardedFetch,
  isPrivateAddress,
  readTextLimited,
} from '../../src/tools/web-guard';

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
    'not-an-ip',
  ])('blocks %s', ip => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700::1111'])(
    'allows %s',
    ip => {
      expect(isPrivateAddress(ip)).toBe(false);
    }
  );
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
      { resolver: async () => [{ address: '10.0.0.7', family: 4 }], fetch: fetchFn }
    );
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it('applies denylist and allowlist patterns', async () => {
    const deps = { resolver: async () => PUBLIC, fetch: vi.fn().mockResolvedValue(ok()) };
    await expect(
      guardedFetch('https://a.bad.com/', {}, policy({ denylist: ['*.bad.com'] }), deps)
    ).rejects.toThrow(/denylist/);
    await expect(
      guardedFetch('https://other.com/', {}, policy({ allowlist: ['good.com'] }), deps)
    ).rejects.toThrow(/allowlist/);
    await expect(
      guardedFetch('https://good.com/', {}, policy({ allowlist: ['good.com'] }), deps)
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

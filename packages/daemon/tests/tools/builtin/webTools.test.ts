import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createWebBrowseTool,
  createWebSearchTool,
} from '../../../src/tools/builtin/webTools';
import { DEFAULT_WEB_POLICY } from '../../../src/tools/web-guard';
import { WebSlots } from '../../../src/tools/web-slots';
import { WebSearchError } from '../../../src/tools/web-search';

const deps = {
  resolver: async () => [{ address: '93.184.216.34', family: 4 as const }],
  // guardedFetch uses undici's fetch by default; hand it the mocked global.
  fetch: ((...args: Parameters<typeof fetch>) =>
    global.fetch(...args)) as typeof fetch,
};

describe('webTools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Mock global fetch
    global.fetch = vi.fn();
  });

  describe('web_browse', () => {
    it('should browse a url and return text content', async () => {
      const tool = createWebBrowseTool(DEFAULT_WEB_POLICY, deps);

      const mockHtml = `
        <html>
          <head><title>Test Page</title></head>
          <body>
            <h1>Hello World</h1>
            <p>This is a test page.</p>
            <script>console.log("ignore me");</script>
            <style>.ignore { display: none; }</style>
          </body>
        </html>
      `;

      (global.fetch as any).mockResolvedValue({
        ok: true,
        text: () => Promise.resolve(mockHtml),
      });

      const result = await tool.execute({ url: 'https://example.com' });

      expect(global.fetch).toHaveBeenCalledWith(
        'https://example.com/',
        expect.any(Object)
      );
      expect(result.content).toContain('Hello World');
      expect(result.content).toContain('This is a test page.');
      expect(result.content).not.toContain('console.log');
      expect(result.title).toBe('Test Page');
    });

    it('should handle browse errors', async () => {
      const tool = createWebBrowseTool(DEFAULT_WEB_POLICY, deps);

      (global.fetch as any).mockResolvedValue({
        ok: false,
        statusText: 'Not Found',
      });

      // The reason phrase is the server's text, so it is marked (ADR-024)
      await expect(
        tool.execute({ url: 'https://example.com/404' })
      ).rejects.toThrow(
        /^Failed to browse https:\/\/example\.com\/404: undefined <external id="([0-9a-f]+)" source="web" ref="https:\/\/example\.com\/404">Not Found<\/external id="\1">$/
      );
    });
  });
});

describe('several pages at once', () => {
  type Reply = {
    status?: number;
    html?: string;
    headers?: Record<string, string>;
  };
  /** A web whose pages answer when told to; what was asked for, in order. */
  function web(options: { total?: number; perHost?: number } = {}) {
    const asked: { url: string; answer: (reply?: Reply) => void }[] = [];
    const tool = createWebBrowseTool(DEFAULT_WEB_POLICY, {
      resolver: deps.resolver,
      slots: new WebSlots({
        total: options.total ?? 8,
        perHost: options.perHost ?? 2,
      }),
      backoffMs: 20,
      fetch: ((url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason as Error)
          );
          asked.push({
            url,
            answer: ({ status = 200, html = '<p>text</p>', headers } = {}) =>
              resolve(new Response(html, { status, headers })),
          });
        })) as typeof fetch,
    });
    const browse = (url: string, abortSignal?: AbortSignal) =>
      (tool as any).execute({ url }, { abortSignal }) as Promise<{
        content: string;
      }>;
    const urls = () => asked.map(a => a.url);
    return { asked, browse, urls };
  }
  const settle = () => new Promise(resolve => setTimeout(resolve, 5));

  it('loads other sites while one is slow, and two pages of one site', async () => {
    const { asked, browse, urls } = web();
    const pages = [
      'https://a.example/1',
      'https://a.example/2',
      'https://a.example/3',
      'https://b.example/1',
    ].map(url => browse(url));
    await settle();
    expect(urls()).toEqual([
      'https://a.example/1',
      'https://a.example/2',
      'https://b.example/1',
    ]);
    asked[0]!.answer();
    await settle();
    expect(urls().at(-1)).toBe('https://a.example/3');
    for (const { answer } of asked) answer();
    expect((await Promise.all(pages)).map(p => p.content)).toEqual(
      Array(4).fill('text')
    );
  });

  it('stops at the limit in all, and then goes on in order', async () => {
    const { asked, browse, urls } = web({ total: 1 });
    const pages = ['a', 'b', 'c'].map(h => browse(`https://${h}.example/`));
    for (const count of [1, 2, 3]) {
      await settle();
      expect(asked).toHaveLength(count);
      asked[count - 1]!.answer();
    }
    await Promise.all(pages);
    expect(urls()).toEqual([
      'https://a.example/',
      'https://b.example/',
      'https://c.example/',
    ]);
  });

  it('leaves the queue at once when its worker is paused', async () => {
    const { asked, browse, urls } = web({ total: 1 });
    const first = browse('https://a.example/');
    await settle();
    const abort = new AbortController();
    const waiting = browse('https://b.example/', abort.signal);
    const last = browse('https://c.example/');
    await settle();
    abort.abort(new Error('paused'));
    await expect(waiting).rejects.toThrow('paused');
    expect(asked).toHaveLength(1);
    // Its place goes to the next one
    asked[0]!.answer();
    await settle();
    expect(urls()).toEqual(['https://a.example/', 'https://c.example/']);
    asked[1]!.answer();
    await Promise.all([first, last]);
  });

  it('gives its slot back when it is paused or fails while loading', async () => {
    const { asked, browse } = web({ total: 1 });
    const abort = new AbortController();
    const paused = browse('https://a.example/', abort.signal);
    await settle();
    abort.abort(new Error('paused'));
    await expect(paused).rejects.toThrow('paused');
    const missing = browse('https://b.example/');
    await settle();
    asked[1]!.answer({ status: 404 });
    await expect(missing).rejects.toThrow('404');
    const next = browse('https://c.example/');
    await settle();
    asked[2]!.answer();
    await next;
  });

  it('lets others go first while it waits to try again', async () => {
    const { asked, browse, urls } = web({ total: 1 });
    const limited = browse('https://a.example/');
    await settle();
    const other = browse('https://b.example/');
    asked[0]!.answer({ status: 429 });
    await settle();
    expect(urls()).toEqual(['https://a.example/', 'https://b.example/']);
    asked[1]!.answer();
    await other;
    await vi.waitFor(() => expect(asked).toHaveLength(3));
    asked[2]!.answer();
    expect((await limited).content).toBe('text');
  });

  it('gives a site that asked for fewer pages none, from anyone, until its rest is over', async () => {
    const { asked, browse, urls } = web();
    const limited = browse('https://a.example/1');
    const sameSite = browse('https://a.example/2');
    await settle();
    asked[0]!.answer({ status: 429 });
    asked[1]!.answer();
    await sameSite;
    // Its own retry and a third page wait; another site doesn't
    const third = browse('https://a.example/3');
    const other = browse('https://b.example/');
    await settle();
    expect(urls().slice(2)).toEqual(['https://b.example/']);
    asked[2]!.answer();
    await other;
    await vi.waitFor(() => expect(asked).toHaveLength(5));
    expect(urls().slice(3).sort()).toEqual([
      'https://a.example/1',
      'https://a.example/3',
    ]);
    for (const { answer } of asked.slice(3)) answer();
    await Promise.all([limited, third]);
  });

  it('waits as long as the site says, within reason', async () => {
    const { asked, browse } = web();
    const page = browse('https://a.example/');
    await settle();
    const start = performance.now();
    asked[0]!.answer({ status: 429, headers: { 'retry-after': '1' } });
    await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: 2000 });
    expect(performance.now() - start).toBeGreaterThanOrEqual(950);
    asked[1]!.answer();
    await page;
  });
});

describe('interrupting web tools', () => {
  it.each([
    ['web_browse', createWebBrowseTool, { url: 'https://example.com' }],
  ])('%s stops when aborted', async (_id, create, input) => {
    const abort = new AbortController();
    abort.abort(new Error('stop'));
    await expect(
      (create() as any).execute(input, { abortSignal: abort.signal })
    ).rejects.toThrow(/abort|stop/i);
  });
});

describe('web_browse of a site that does not answer', () => {
  /** A site that answers nothing until the request is given up. */
  const silent = ((_url: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () =>
        reject(new DOMException('This operation was aborted', 'AbortError'))
      );
    })) as unknown as typeof fetch;

  it('tries again, then says how long it waited', async () => {
    const fetching = vi.fn(silent);
    const tool = createWebBrowseTool(
      { ...DEFAULT_WEB_POLICY, timeout_ms: 20 },
      { ...deps, fetch: fetching, slots: new WebSlots(), backoffMs: 1 }
    );
    await expect(
      (tool as any).execute({ url: 'https://slow.example/' }, {})
    ).rejects.toThrow('timed out after 20ms');
    expect(fetching).toHaveBeenCalledTimes(3);
  });
});

describe('web_search', () => {
  const search = (error: Error) =>
    (
      createWebSearchTool({
        search: async () => {
          throw error;
        },
      }) as any
    ).execute({ query: 'q' }, {}) as Promise<unknown>;

  it('tells the worker to go on without it when it is not set up', async () => {
    await expect(
      search(new WebSearchError('not_set_up', 'no service'))
    ).rejects.toThrow('is not set up in this office. Do not call it again');
  });

  it('leaves a failure that may pass as it is, to try again', async () => {
    const passing = new WebSearchError('unavailable', 'Tavily is busy');
    await expect(search(passing)).rejects.toBe(passing);
    const other = new Error('reset');
    await expect(search(other)).rejects.toBe(other);
  });
});

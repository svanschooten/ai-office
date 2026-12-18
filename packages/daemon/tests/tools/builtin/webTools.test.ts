import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createWebSearchTool,
  createWebBrowseTool,
} from '../../../src/tools/builtin/webTools';
import { DEFAULT_WEB_POLICY } from '../../../src/tools/web-guard';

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

  describe('web_search', () => {
    it('should search the web and return results', async () => {
      const tool = createWebSearchTool(DEFAULT_WEB_POLICY, deps);

      const mockHtml = `
        <html>
          <body>
            <div class="result__body">
              <a class="result__a" href="https://example.com/1">Result 1</a>
              <p class="result__snippet">Snippet 1</p>
            </div>
            <div class="result__body">
              <a class="result__a" href="https://example.com/2">Result 2</a>
              <p class="result__snippet">Snippet 2</p>
            </div>
          </body>
        </html>
      `;

      (global.fetch as any).mockResolvedValue({
        ok: true,
        text: () => Promise.resolve(mockHtml),
      });

      const result = await tool.execute({ query: 'test query' });

      expect(global.fetch).toHaveBeenCalled();
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        title: 'Result 1',
        url: 'https://example.com/1',
        description: 'Snippet 1',
      });
    });

    it.each([
      [
        'DuckDuckGo Lite',
        'duckduckgo.com/lite/',
        `<table>
          <tr><td><a class="result-link" href="https://example.com/1">Result <b>1</b></a></td></tr>
          <tr><td class="result-snippet">Snippet <b>1</b></td></tr>
        </table>`,
        { description: 'Snippet 1' },
      ],
      [
        'Bing',
        'bing.com',
        `<ol><li class="b_algo"><h2><a href="https://example.com/1" h="x">Result <strong>1</strong></a></h2>
          <p>Snippet <strong>1</strong></p></li></ol>`,
        { description: 'Snippet 1' },
      ],
      [
        'Google',
        'google.com',
        `<a href="/url?q=https%3A%2F%2Fexample.com%2F1&amp;sa=U">Result <span>1</span></a>
         <a href="/url?q=https://www.google.com/preferences&amp;sa=U">Settings</a>`,
        { description: '' },
      ],
    ])(
      'falls back to %s and reads its results',
      async (_name, host, html, expected) => {
        const tool = createWebSearchTool(DEFAULT_WEB_POLICY, deps);
        // Only this endpoint answers; the ones before it fail
        (global.fetch as any).mockImplementation(async (url: string) =>
          String(url).includes(host)
            ? { ok: true, text: () => Promise.resolve(html) }
            : { ok: false, statusText: 'Service Unavailable' }
        );

        const result = await tool.execute({ query: 'test query' });

        expect(result).toEqual([
          { title: 'Result 1', url: 'https://example.com/1', ...expected },
        ]);
      }
    );

    it('should handle search errors', async () => {
      const tool = createWebSearchTool(DEFAULT_WEB_POLICY, deps);

      (global.fetch as any).mockResolvedValue({
        ok: false,
        statusText: 'Internal Server Error',
      });

      await expect(tool.execute({ query: 'test query' })).rejects.toThrow(
        'Search returned no results or failed'
      );
    });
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

describe('interrupting web tools', () => {
  it.each([
    ['web_browse', createWebBrowseTool, { url: 'https://example.com' }],
    ['web_search', createWebSearchTool, { query: 'x' }],
  ])('%s stops when aborted', async (_id, create, input) => {
    const abort = new AbortController();
    abort.abort(new Error('stop'));
    await expect(
      (create() as any).execute(input, { abortSignal: abort.signal })
    ).rejects.toThrow(/abort|stop/i);
  });
});

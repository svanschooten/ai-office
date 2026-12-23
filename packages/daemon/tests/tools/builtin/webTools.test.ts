import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createWebBrowseTool } from '../../../src/tools/builtin/webTools';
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
  ])('%s stops when aborted', async (_id, create, input) => {
    const abort = new AbortController();
    abort.abort(new Error('stop'));
    await expect(
      (create() as any).execute(input, { abortSignal: abort.signal })
    ).rejects.toThrow(/abort|stop/i);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchServiceId } from '@svanschooten/ai-office-core/config/web-search';
import { createWebSearchTool } from '../../src/tools/builtin/webTools';
import { WebSearch, WebSearchDeps } from '../../src/tools/web-search';

type Answer = [status: number, body?: unknown, headers?: HeadersInit] | Error;

/** A search whose service gives these answers in turn, the last one on. */
function searchWith(
  service: SearchServiceId | undefined,
  answers: Answer[],
  deps: Partial<WebSearchDeps> = {}
) {
  const send = vi.fn(async (_url: string, _init: RequestInit) => {
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (answer instanceof Error) throw answer;
    const [status, body = {}, headers = {}] = answer;
    return new Response(
      typeof body === 'string' ? body : JSON.stringify(body),
      { status, headers }
    );
  });
  const told = { problem: vi.fn(), working: vi.fn() };
  const search = new WebSearch({
    service: () => service,
    key: () => ({ key: 'the-key', source: 'secret' }),
    onProblem: told.problem,
    onWorking: told.working,
    fetch: send as unknown as typeof fetch,
    backoffMs: 1,
    ...deps,
  });
  return { search, send, told };
}

const tavily = {
  results: [{ title: 'A', url: 'https://a.example/', content: 'About A' }],
};
const found = [
  { title: 'A', url: 'https://a.example/', description: 'About A' },
];

describe('WebSearch', () => {
  it('asks Tavily, with the key in a header', async () => {
    const { search, send } = searchWith('tavily', [[200, tavily]]);
    expect(await search.search('what is A')).toEqual(found);
    const [url, init] = send.mock.calls[0]!;
    expect(url).toBe('https://api.tavily.com/search');
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer the-key' },
    });
    expect(JSON.parse(init.body as string)).toMatchObject({
      query: 'what is A',
      search_depth: 'basic',
    });
  });

  it('asks Brave, and reads an answer without results', async () => {
    const { search, send } = searchWith('brave', [
      [
        200,
        {
          web: {
            results: [
              {
                title: '<strong>A</strong>',
                url: 'https://a.example/',
                description: 'About A',
              },
            ],
          },
        },
      ],
      [200, { type: 'search' }],
    ]);
    expect(await search.search('a & b')).toEqual(found);
    const [url, init] = send.mock.calls[0]!;
    expect(new URL(url).origin).toBe('https://api.search.brave.com');
    expect(new URL(url).searchParams.get('q')).toBe('a & b');
    expect(url).not.toContain('the-key');
    expect(init).toMatchObject({
      redirect: 'error',
      headers: { 'X-Subscription-Token': 'the-key' },
    });
    expect(await search.search('nothing')).toEqual([]);
  });

  it.each<[string, SearchServiceId, Answer, string]>([
    ['a wrong Tavily key', 'tavily', [401], 'refused'],
    [
      'a wrong Brave key',
      'brave',
      [422, { error: { code: 'SUBSCRIPTION_TOKEN_INVALID' } }],
      'refused',
    ],
    ['a query Brave cannot read', 'brave', [422, {}], 'unavailable'],
    ['a used-up plan', 'tavily', [432], 'limit'],
    ['too many searches', 'brave', [429], 'limit'],
    ['a broken service', 'tavily', [500], 'unavailable'],
    ['no connection', 'tavily', new Error('fetch failed'), 'unavailable'],
    ['an answer that is not JSON', 'tavily', [200, '<html>'], 'unavailable'],
    ['an answer of another shape', 'tavily', [200, {}], 'unavailable'],
  ])('tells %s apart', async (_name, service, answer, reason) => {
    const { search, told } = searchWith(service, [answer]);
    const error = await search.search('x').catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'WebSearchError', reason });
    expect(String(error)).not.toContain('the-key');
    // What may pass by itself is not the user's to fix
    expect(told.problem).toHaveBeenCalledTimes(
      reason === 'unavailable' ? 0 : 1
    );
  });

  it('tries again when the service is busy or fails', async () => {
    const { search, send } = searchWith('tavily', [
      [429],
      new Error('fetch failed'),
      [200, tavily],
    ]);
    expect(await search.search('x')).toEqual(found);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("doesn't keep a worker waiting for long, nor repeat a refused key", async () => {
    const busy = searchWith('brave', [[429, {}, { 'retry-after': '3600' }]]);
    await expect(busy.search.search('x')).rejects.toThrow('status 429');
    expect(busy.send).toHaveBeenCalledTimes(1);
    const refused = searchWith('tavily', [[401]]);
    await expect(refused.search.search('x')).rejects.toThrow('refuses');
    expect(refused.send).toHaveBeenCalledTimes(1);
  });

  it('tells of a problem once, until a search works again', async () => {
    const { search, told } = searchWith('tavily', [
      [401],
      [401],
      [200, tavily],
      [401],
    ]);
    await search.search('1').catch(() => {});
    await search.search('2').catch(() => {});
    expect(told.problem).toHaveBeenCalledTimes(1);
    expect(told.working).not.toHaveBeenCalled();
    await search.search('3');
    expect(told.working).toHaveBeenCalledTimes(1);
    await search.search('4').catch(() => {});
    expect(told.problem).toHaveBeenCalledTimes(2);
  });

  it('stops waiting when its worker is interrupted', async () => {
    const { search } = searchWith('tavily', [[500]], { backoffMs: 60_000 });
    const abort = new AbortController();
    const searching = search.search('x', abort.signal);
    setTimeout(() => abort.abort(new Error('stop')), 5);
    await expect(searching).rejects.toThrow(/abort|stop/i);
  });
});

describe('an answer that never ends', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is given up, also when Node lost the time limit of the request', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(
      new AbortController().signal
    );
    const { search } = searchWith('tavily', [], {
      fetch: async () => new Response(new ReadableStream()),
    });
    let error: unknown;
    void search.search('x').catch(e => (error = e));
    // Each try has its own time limit
    await vi.waitFor(() => {
      vi.advanceTimersByTime(30_000);
      expect(String(error)).toContain('not received within 30000ms');
    });
  });
});

describe('web_search', () => {
  const run = (search: WebSearch | undefined) =>
    (createWebSearchTool(search) as any).execute({ query: 'x' }, {});

  it('gives the results', async () => {
    const { search } = searchWith('tavily', [[200, tavily]]);
    expect(await run(search)).toEqual(found);
  });

  it('tells the worker not to try again when it is not set up', async () => {
    const none = searchWith(undefined, [[200]]);
    const keyless = searchWith('tavily', [[200]], { key: () => undefined });
    for (const search of [undefined, none.search, keyless.search]) {
      await expect(run(search)).rejects.toThrow('Do not call it again');
    }
    expect(none.send).not.toHaveBeenCalled();
    expect(keyless.send).not.toHaveBeenCalled();
    expect(none.told.problem).toHaveBeenCalledTimes(1);
  });

  it('tells the worker what is wrong, and to go on', async () => {
    const { search } = searchWith('tavily', [[401]]);
    await expect(run(search)).rejects.toThrow(
      /Tavily refuses its API key.*Go on without it/
    );
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiRequestError,
  FetchApiClient,
  FetchInit,
  InvalidAnswerError,
  StreamFrame,
  UnreachableError,
} from '@svanschooten/ai-office-contract';

/** An answer as `fetch` gives it, with the body in the given pieces. */
function answer(
  status: number,
  text: string,
  { etag, chunks = [text] }: { etag?: string; chunks?: string[] } = {}
) {
  const encoder = new TextEncoder();
  const cancel = vi.fn(async () => undefined);
  let i = 0;
  return {
    cancel,
    response: {
      status,
      ok: status >= 200 && status < 300,
      headers: {
        get: (name: string) => (name === 'etag' ? (etag ?? null) : null),
      },
      text: async () => text,
      body: {
        getReader: () => ({
          read: async () =>
            i < chunks.length
              ? { done: false, value: encoder.encode(chunks[i++]) }
              : { done: true },
          cancel,
        }),
      },
    },
  };
}

function stubFetch(...answers: ReturnType<typeof answer>[]) {
  const calls: { url: string; init: FetchInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: FetchInit) => {
      calls.push({ url, init });
      return answers.shift()!.response;
    })
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FetchApiClient', () => {
  it('sends requests to this origin by default, with the headers given', async () => {
    const calls = stubFetch(answer(200, '{"items":[],"nextCursor":null}'));
    const client = new FetchApiClient({
      headers: () => ({ 'x-requested-with': 'web' }),
    });
    await client.getProjects({ limit: 5, cursor: undefined });
    expect(calls[0]!.url).toBe('/api/v1/projects?limit=5');
    expect(calls[0]!.init).toMatchObject({
      method: 'GET',
      redirect: 'error',
      headers: { accept: 'application/json', 'x-requested-with': 'web' },
    });
  });

  it('sends a JSON body and If-Match, and reports the ETag', async () => {
    const calls = stubFetch(answer(200, '{}', { etag: '"v2"' }));
    const client = new FetchApiClient({ baseUrl: 'https://office:5300' });
    const onVersion = vi.fn();
    await client.patchProjectsById('p 1', { name: 'New' } as never, {
      ifMatch: '"v1"',
      onVersion,
    });
    expect(calls[0]!.url).toBe('https://office:5300/api/v1/projects/p%201');
    expect(calls[0]!.init.body).toBe('{"name":"New"}');
    expect(calls[0]!.init.headers).toMatchObject({
      'content-type': 'application/json',
      'if-match': '"v1"',
    });
    expect(onVersion).toHaveBeenCalledWith('"v2"');
  });

  it("throws the API's error", async () => {
    stubFetch(
      answer(
        404,
        JSON.stringify({
          error: { code: 'not_found', message: 'No such project' },
        })
      )
    );
    const error = await new FetchApiClient().getProjectsById('x').catch(e => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 404, code: 'not_found' });
  });

  it('names the daemon it cannot reach', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed', {
          cause: new Error('ECONNREFUSED'),
        });
      })
    );
    const error = await new FetchApiClient({ baseUrl: 'http://office:5300' })
      .getHealth()
      .catch(e => e);
    expect(error).toBeInstanceOf(UnreachableError);
    expect(error.message).toBe(
      "Can't reach the daemon at http://office:5300: ECONNREFUSED"
    );
  });

  it("passes the caller's signal along, and throws its reason when it aborts", async () => {
    let sent: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: FetchInit) =>
          new Promise((_resolve, reject) => {
            sent = init.signal;
            init.signal.addEventListener('abort', () =>
              reject(init.signal.reason)
            );
          })
      )
    );
    const caller = new AbortController();
    const request = new FetchApiClient().getHealth({ signal: caller.signal });
    const gaveUp = new DOMException('left the page', 'AbortError');
    caller.abort(gaveUp);
    await expect(request).rejects.toBe(gaveUp);
    expect(sent?.aborted).toBe(true);
  });

  it('still times out a request that has a signal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: FetchInit) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(init.signal.reason)
            );
          })
      )
    );
    const error = await new FetchApiClient()
      .getHealth({ signal: new AbortController().signal, timeoutMs: 10 })
      .catch(e => e);
    expect(error).toBeInstanceOf(UnreachableError);
    expect(error.message).toContain('no answer within 0.01s');
  });

  it('checks each answer with the validate option', async () => {
    stubFetch(answer(200, '{"ok":true}'), answer(200, '{"ok":"yes"}'));
    const validate = vi.fn((body: unknown) => {
      if (typeof (body as { ok?: unknown }).ok !== 'boolean') {
        throw new Error('ok is not a boolean');
      }
    });
    const client = new FetchApiClient({ validate });
    await expect(client.getHealth()).resolves.toEqual({ ok: true });
    expect(validate).toHaveBeenCalledWith(
      { ok: true },
      { method: 'GET', path: '/health', route: '/health' }
    );
    const error = await client.getHealth().catch(e => e);
    expect(error).toBeInstanceOf(InvalidAnswerError);
    expect(error).toMatchObject({
      method: 'GET',
      path: '/health',
      route: '/health',
    });
    expect(error.message).toBe(
      "The daemon's answer to GET /health isn't what the API promises: ok is not a boolean"
    );
  });

  it('names the route of a request as openapi.json does', async () => {
    stubFetch(answer(200, '{"tasks":[]}'));
    const validate = vi.fn();
    await new FetchApiClient({ validate }).getProjectsByIdPlan('p 1');
    expect(validate).toHaveBeenCalledWith(
      { tasks: [] },
      {
        method: 'GET',
        path: '/projects/p%201/plan',
        route: '/projects/{id}/plan',
      }
    );
  });

  it('returns what the check returns, or the answer if it returns nothing', async () => {
    stubFetch(answer(200, '{"ok":true}'), answer(200, '{"ok":true}'));
    const parsing = new FetchApiClient({
      validate: answer => ({ ...(answer as object), checked: true }),
    });
    await expect(parsing.getHealth()).resolves.toEqual({
      ok: true,
      checked: true,
    });
    const checking = new FetchApiClient({ validate: () => undefined });
    await expect(checking.getHealth()).resolves.toEqual({ ok: true });
  });

  it('checks an empty answer as undefined, and returns it as {}', async () => {
    stubFetch(answer(204, ''));
    const validate = vi.fn();
    await expect(
      new FetchApiClient({ validate }).deleteAuthSession()
    ).resolves.toEqual({});
    expect(validate).toHaveBeenCalledWith(undefined, expect.anything());
  });

  it('tells no version of an answer that fails the check', async () => {
    stubFetch(answer(200, '{}', { etag: '"v1"' }));
    const onVersion = vi.fn();
    const client = new FetchApiClient({
      validate: () => {
        throw new Error('no');
      },
    });
    await expect(client.getHealth({ onVersion })).rejects.toBeInstanceOf(
      InvalidAnswerError
    );
    expect(onVersion).not.toHaveBeenCalled();
  });

  it('uses the connection a subclass gives', async () => {
    const fetch = vi.fn(async () => answer(200, '{"ok":true}').response);
    class Pinned extends FetchApiClient {
      protected override connection() {
        return { origin: 'http://localhost', where: '/run/office.sock', fetch };
      }
    }
    await new Pinned().getHealth();
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost/api/v1/health',
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('streams events arriving in pieces and closes when the caller stops', async () => {
    const stream = answer(200, '', {
      chunks: ['id: 1\ndata: {"a"', ':1}\n\nid: 2\ndata: {}\n\n', 'id: 3\n\n'],
    });
    const calls = stubFetch(stream);
    const frames: StreamFrame[] = [];
    for await (const frame of new FetchApiClient().stream(
      { since: 4 },
      new AbortController().signal
    )) {
      frames.push(frame);
      if (frames.length === 2) break;
    }
    expect(calls[0]!.url).toBe('/api/v1/events?since=4');
    expect(calls[0]!.init.headers['accept']).toBe('text/event-stream');
    expect(frames).toEqual([
      { id: 1, data: '{"a":1}' },
      { id: 2, data: '{}' },
    ]);
    expect(stream.cancel).toHaveBeenCalled();
  });

  it("throws the caller's reason when the caller stops a stream", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: FetchInit) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(init.signal.reason)
            );
          })
      )
    );
    const caller = new AbortController();
    const frames = new FetchApiClient().stream({}, caller.signal);
    const next = frames.next();
    const gaveUp = new DOMException('closed the view', 'AbortError');
    caller.abort(gaveUp);
    await expect(next).rejects.toBe(gaveUp);
  });

  it('still counts a stream that went silent as unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: FetchInit) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(init.signal.reason)
            );
          })
      )
    );
    const frames = new FetchApiClient().stream(
      {},
      new AbortController().signal,
      10
    );
    const error = await frames.next().catch(e => e);
    expect(error).toBeInstanceOf(UnreachableError);
    expect(error.message).toContain('the stream went silent');
  });

  it('gives up on an answer that never ends, when fetch forgets its signal', async () => {
    const { response } = answer(200, '');
    const never = () => new Promise<never>(() => undefined);
    vi.stubGlobal('fetch', async () => ({
      ...response,
      text: never,
      body: { getReader: () => ({ read: never, cancel: async () => {} }) },
    }));
    const client = new FetchApiClient({ baseUrl: 'https://office:5300' });
    await expect(client.getHealth({ timeoutMs: 20 })).rejects.toThrow(
      'no answer within 0.02s'
    );

    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error('enough')), 20);
    await expect(client.stream({}, stop.signal).next()).rejects.toThrow(
      'enough'
    );
    await expect(
      client.stream({}, new AbortController().signal, 20).next()
    ).rejects.toThrow('the stream went silent');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { createRequire } from 'module';
import { Agent } from '@mastra/core/agent';
import { BackendService } from '../../../src/runtime/backends/backend-service';
import {
  classifyModelError,
  isBackendFault,
} from '../../../src/runtime/model-errors';

const KEY = 'key-of-the-owner';
const TEXT = 'text of a project';

/** Two servers: the backend, which sends every request on, and another one. */
describe('a backend that redirects', () => {
  let arrived: string[];
  let status: number;
  let servers: http.Server[];
  let base: string;
  let other: string;

  const listen = async (handler: http.RequestListener): Promise<string> => {
    const server = http.createServer(handler);
    servers.push(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  beforeEach(async () => {
    arrived = [];
    servers = [];
    other = await listen((req, res) => {
      let body = '';
      req.on('data', chunk => (body += String(chunk)));
      req.on('end', () => {
        arrived.push(
          `${req.method} ${req.url} ${JSON.stringify(req.headers)} ${body}`
        );
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [], models: [] }));
      });
    });
    base = await listen((req, res) => {
      req.resume();
      res.writeHead(status, { location: `${other}/moved${req.url}` }).end();
    });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });

  const serviceFor = (type: string, url = base) =>
    new BackendService({
      get: () => ({ type, url, api_key: KEY, timeout: 10_000 }) as never,
      ids: () => ['b'],
    });

  const ask = async (type: string) => {
    const agent = new Agent({
      id: 'a',
      name: 'a',
      instructions: 'answer',
      maxRetries: 0,
      model: serviceFor(type).getModel('b', 'some-model').modelConfig,
    });
    return agent.generate(TEXT).then(
      () => 'answered',
      (error: unknown) => error
    );
  };

  const types = ['ollama', 'openai', 'openai-compatible', 'anthropic'];

  it.each(
    types.flatMap(type => [301, 307, 308].map(code => [type, code] as const))
  )('sends no text of a project on for %s with a %i', async (type, code) => {
    status = code;
    const outcome = await ask(type);
    expect(arrived).toEqual([]);
    expect(String(outcome)).toContain(
      `If you trust that server, set ${other}/moved as the url of the backend`
    );
    // Not tried again: the office puts the backend aside
    expect(isBackendFault(classifyModelError(outcome)!)).toBe(true);
  });

  it.each(['openai', 'anthropic'])(
    'follows none from the usual address of %s',
    async type => {
      const asked: string[] = [];
      vi.stubGlobal('fetch', (input: string, init: RequestInit) => {
        asked.push(`${new URL(input).host} ${init.redirect}`);
        return Promise.resolve(
          new Response(null, { status: 307, headers: { location: other } })
        );
      });
      const agent = new Agent({
        id: 'a',
        name: 'a',
        instructions: 'answer',
        maxRetries: 0,
        model: new BackendService({
          get: () => ({ type, api_key: KEY, timeout: 10_000 }) as never,
          ids: () => ['b'],
        }).getModel('b', 'some-model').modelConfig,
      });
      await expect(agent.generate(TEXT)).rejects.toThrow(`to ${other}`);
      expect(asked).toEqual([`api.${type}.com manual`]);
    }
  );

  it('asks a server with a slash at the end of its address without two', async () => {
    const seen: string[] = [];
    const server = await listen((req, res) => {
      seen.push(req.url ?? '');
      req.resume();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ models: [] }));
    });
    await serviceFor('ollama', `${server}/`).listModels('b');
    expect(seen).toEqual(['/api/tags']);
  });

  it.each(types)('lists no models of another server for %s', async type => {
    status = 307;
    const listed = serviceFor(type).listModels('b');
    await expect(listed).rejects.toThrow(`to ${other}`);
    expect(arrived).toEqual([]);
  });

  it('checks the key with no other server', async () => {
    status = 307;
    await expect(serviceFor('openai-compatible').checkKey('b')).rejects.toThrow(
      `to ${other}`
    );
    expect(arrived).toEqual([]);
  });

  it('is installed with the version of Mastra that these tests ran with', () => {
    // BackendModel uses the inside of Mastra, which any version may change
    const { dependencies } = createRequire(import.meta.url)(
      '../../../package.json'
    ) as { dependencies: Record<string, string> };
    expect(dependencies['@mastra/core']).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

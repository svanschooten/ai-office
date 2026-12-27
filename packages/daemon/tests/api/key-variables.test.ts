import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { createOffice, OfficeApp } from '../../src/composition';
import { officeHeaders } from '../../../../tests/helpers/auth';
import { OfficeDatabase } from '../../src/store/office-database';
import { ExecutionService } from '../../src/runtime/execution/service';
import { stubEmbedder } from '../../../../tests/helpers/office';

describe('variables a client may name, on a running office', () => {
  let home: string;
  let config: OfficeConfig;
  let app: OfficeApp;

  beforeAll(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-variables-'));
    fs.rmSync(home, { recursive: true });
    config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    app = createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
    });
    await app.start();
  });

  afterAll(async () => {
    await app.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });

  const send = async (method: string, url: string, body: unknown) => {
    const server = (app.api as any).server;
    if (!server.listening) {
      await new Promise(r => server.once('listening', r));
    }
    const res = await fetch(
      `http://127.0.0.1:${server.address().port}/api/v1${url}`,
      {
        method,
        headers: {
          ...officeHeaders(home),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }
    );
    return { status: res.status, text: await res.text() };
  };
  const list = (...names: string[]) =>
    fs.writeFileSync(config.paths.keyVariablesFile, `${names.join('\n')}\n`);

  it('adds and changes a backend with a listed variable only', async () => {
    const add = () =>
      send('POST', '/backends', {
        id: 'mine',
        type: 'openai-compatible',
        url: 'http://127.0.0.1:9/v1',
        api_key_env: 'MY_KEY',
      });
    expect((await add()).status).toBe(400);
    list('MY_KEY');
    expect((await add()).status).toBe(201);
    const change = () =>
      send('PATCH', '/backends/mine', { api_key_env: 'NEXT_KEY' });
    expect((await change()).status).toBe(400);
    list('MY_KEY', 'NEXT_KEY');
    expect((await change()).status).toBe(200);
  });

  it('holds web.search to the list, from both routes', async () => {
    list();
    const search = (value: object) =>
      send('PATCH', '/settings', { web: { search: value } });
    for (const refused of [
      await search({ service: 'tavily', api_key_env: 'SEARCH_KEY' }),
      await search({ api_key_env: 'SEARCH_KEY' }),
      await send('POST', '/web-search/connect', {
        service: 'tavily',
        api_key_env: 'SEARCH_KEY',
      }),
    ]) {
      expect(refused.status).toBe(400);
      expect(refused.text).toContain('api-key-variables.txt');
    }
    expect(fs.readFileSync(config.paths.configFile, 'utf8')).not.toContain(
      'SEARCH_KEY'
    );

    const own = await search({
      service: 'tavily',
      api_key_env: 'TAVILY_API_KEY',
    });
    expect(own.status).toBe(200);
    // Tavily's variable is not Brave's to have
    expect((await search({ service: 'brave' })).status).toBe(400);
    list('SEARCH_KEY');
    expect((await search({ api_key_env: 'SEARCH_KEY' })).status).toBe(200);
  });
});

import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../../tests/helpers/cli';

const finished = {
  id: 'project-1',
  name: 'Report',
  completedAt: '2026-03-12T15:00:00.000Z',
  elapsedMs: 90 * 60_000,
  activeMs: 45 * 60_000,
  totals: {
    cost: 0.12,
    calls: 3,
    requests: 3,
    inputTokens: 450,
    outputTokens: 50,
    cachedTokens: 100,
  },
  models: [
    { backend: 'local', model: 'model-a', unpricedCalls: 2 },
    { backend: 'remote', model: 'model-b', unpricedCalls: 0 },
  ],
};

let server: Server;
let home: string;
let port: number;
let requests: string[];
let items: (typeof finished | Record<string, unknown>)[];

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'ai-office-results-'));
  requests = [];
  items = [finished];
  server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ items }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  rmSync(home, { recursive: true, force: true });
});

const results = (...options: string[]) =>
  runCli(['project', 'results', ...options], {
    home,
    env: { AI_OFFICE_PORT: String(port) },
  });

describe('project results', () => {
  it('shows completion, time, tokens, models and the known part of cost', async () => {
    items.push({
      ...finished,
      id: 'legacy',
      name: 'Legacy',
      completedAt: null,
      elapsedMs: null,
      activeMs: null,
      totals: { ...finished.totals, cost: 0, calls: 2 },
      models: [finished.models[0]],
    });
    const { out, err, code } = await results();
    expect({ code, err }).toEqual({ code: 0, err: '' });
    expect(
      out
        .trimEnd()
        .split('\n')
        .map(row => row.split(/ {2,}/))
    ).toEqual([
      [
        'Name',
        'Completed',
        'Total time',
        'At work',
        'Cost',
        'Tokens',
        'Models',
      ],
      [
        'Report',
        finished.completedAt,
        '1h 30m',
        '45m',
        '$0.1200 + unknown',
        '500',
        'local/model-a (unpriced), remote/model-b',
      ],
      ['Legacy', '-', '-', '-', 'Unknown', '500', 'local/model-a (unpriced)'],
    ]);
    expect(requests).toEqual(['GET /api/v1/projects/results']);
  });

  it('asks the daemon to include jobs and routine runs, and keeps the data in JSON', async () => {
    const { out, err, code } = await results('--all', '--json');
    expect({ code, err }).toEqual({ code: 0, err: '' });
    expect(JSON.parse(out)).toEqual([finished]);
    expect(requests).toEqual(['GET /api/v1/projects/results?all=true']);
  });

  it('reports an empty result in both modes', async () => {
    items = [];
    expect(await results()).toEqual({
      code: 0,
      out: 'No completed projects found.\n',
      err: '',
    });
    expect(await results('--json')).toEqual({ code: 0, out: '[]\n', err: '' });
  });

  it('rejects an unrecognized option without contacting the daemon', async () => {
    expect((await results('--everything')).code).not.toBe(0);
    expect(requests).toEqual([]);
  });
});

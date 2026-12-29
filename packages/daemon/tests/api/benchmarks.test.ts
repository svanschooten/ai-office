import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { SharedBenchmarks } from '../../src/runtime/shared-benchmarks';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';
import { HttpServer } from '../../src/api/http-server';

const run = {
  test: 'haiku',
  round: 1,
  ended: 'completed',
  checks: { passed: 4, total: 5, failed: ['three lines'] },
  seconds: 60,
  tokens: { input: 1000, cached: 0, output: 200 },
  toolCalls: { total: 10, failed: 1 },
  text: 'A dragon counts',
};

describe('/api/v1/benchmarks', () => {
  let home: string;
  let close: () => Promise<unknown>;
  let get: (
    projects?: string[],
    path?: string
  ) => Promise<{ status: number; body: any }>;

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmarks-api-'));
    fs.mkdirSync(path.join(home, 'benchmarks'));
    const { auth } = await testAuth();
    const app = new HttpServer(
      testApiDeps({
        auth,
        benchmarks: new SharedBenchmarks({
          home,
          enabled: () => false,
          published: path.join(home, 'published'),
        }),
      })
    ).getApp();
    const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    close = () => new Promise(resolve => server.close(resolve));
    const { port } = server.address() as AddressInfo;
    get = async (projects, path = '') => {
      const { secret } = await auth.tokens.create({
        name: 'test',
        scopes: ['read'],
        ...(projects === undefined ? {} : { projects }),
      });
      const res = await fetch(
        `http://127.0.0.1:${port}/api/v1/benchmarks${path}`,
        {
          headers: bearer(secret),
        }
      );
      return { status: res.status, body: await res.json() };
    };
  });
  afterEach(async () => {
    await close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('sums up a run as soon as it is saved, and names a file that is not one', async () => {
    expect((await get()).body).toMatchObject({ items: [], invalid: [] });
    const result = {
      id: 'a',
      version: 1,
      startedAt: '2026-12-25T10:00:00.000Z',
      office: { version: '0.3.0', commit: 'abc123' },
      model: 'some-model',
      runs: 'local',
      settings: {},
      results: [{ ...run, round: 2, cost: 0.5 }, run],
    };
    const save = (name: string, value: unknown) =>
      fs.writeFileSync(
        path.join(home, 'benchmarks', name),
        JSON.stringify(value)
      );
    save('a.json', result);
    save('b.json', { ...result, id: 'other' });

    const { status, body } = await get();

    expect(status).toBe(200);
    expect(body.items).toEqual([
      {
        id: 'a',
        source: 'own',
        startedAt: '2026-12-25T10:00:00.000Z',
        officeVersion: '0.3.0',
        model: 'some-model',
        runs: 'local',
        tests: [
          expect.objectContaining({
            test: 'haiku',
            version: 1,
            era: 'current',
            rounds: 2,
            checksPassed: 8,
            checksTotal: 10,
            failedChecks: [{ name: 'three lines', times: 2 }],
            texts: ['A dragon counts', 'A dragon counts'],
            positions: [],
            perRound: [
              expect.not.objectContaining({ cost: expect.anything() }),
              expect.objectContaining({
                completed: true,
                checksPassed: 4,
                cost: 0.5,
              }),
            ],
          }),
        ],
      },
    ]);
    // The name, not where it is
    expect(body.invalid).toEqual([
      { file: 'b.json', error: expect.stringContaining('other') },
    ]);
  });

  it('gives a swap what its base run came to with the same team', async () => {
    const hired = (position: string) => [
      { position: 'project-manager', count: 1 },
      { position, count: 1 },
    ];
    const save = (id: string, more: object) =>
      fs.writeFileSync(
        path.join(home, 'benchmarks', `${id}.json`),
        JSON.stringify({
          format: 2,
          id,
          startedAt: '2026-12-29T10:00:00.000Z',
          office: { version: '0.5.0' },
          model: 'some-model',
          runs: 'local',
          settings: {},
          ...more,
        })
      );
    const one = { ...run, version: 1 };
    save('base', {
      results: [
        { ...one, hired: hired('coder') },
        { ...one, round: 2, hired: hired('writer') },
      ],
    });
    const swap = { position: 'writer', model: 'other', against: 'base' };
    const results = [{ ...one, hired: hired('writer').reverse() }];
    save('swap', { swap, results });
    save('elsewhere', { swap, results, hardware: 'another PC' });
    save('gone', { swap: { ...swap, against: 'nothing' }, results });

    const { body } = await get();

    const base = (id: string) =>
      body.items.find((b: { id: string }) => b.id === id).tests[0].base;
    const same = { rounds: 1, completed: 1, checksPassed: 4, checksTotal: 5 };
    expect(base('swap')).toEqual({ ...same, seconds: 60 });
    expect(base('elsewhere')).toEqual(same);
    expect(base('gone')).toBeUndefined();
    expect(base('base')).toBeUndefined();
  });

  it('is not for a token limited to projects', async () => {
    expect((await get(['p1'])).status).toBe(403);
  });

  it('tells what sharing a result of yours makes public', async () => {
    const mine = {
      format: 2,
      id: 'mine',
      startedAt: '2026-12-29T10:00:00.000Z',
      office: { version: '0.5.0' },
      model: 'm',
      runs: 'local',
      settings: {},
      swap: { position: 'coder', model: 'n', against: 'my-base' },
      team: ['coder', 'billing-expert'].map(position => ({
        position,
        model: 'm',
        template: 'changed',
        hash: 'ab'.repeat(8),
      })),
      results: [{ ...run, version: 1 }],
    };
    fs.writeFileSync(
      path.join(home, 'benchmarks/mine.json'),
      JSON.stringify(mine)
    );
    const { status, body } = await get(undefined, '/mine/share');
    expect(status).toBe(200);
    expect(JSON.parse(body.content)).toEqual(mine);
    expect(body).toMatchObject({
      fileName: 'mine.json',
      positions: ['billing-expert'],
      texts: ['A dragon counts'],
      missingBase: 'my-base',
    });
    expect((await get(undefined, '/none/share')).status).toBe(404);
  });
});

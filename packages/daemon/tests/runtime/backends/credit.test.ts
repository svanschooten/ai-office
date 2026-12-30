import * as http from 'http';
import type { AddressInfo } from 'net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CreditReader,
  type BackendCredit,
} from '../../../src/runtime/backends/credit';

const KEY = 'sk-very-secret';
const VENICE = 'https://api.venice.ai/api/v1';
const balances = (USD: unknown, more = {}) =>
  JSON.stringify({ data: { balances: { USD, ...more }, rateLimits: [] } });

/**
 * A made-up provider: what is sent to a known one arrives here, by way of
 * the real `fetch`.
 */
describe('CreditReader', () => {
  let server: http.Server;
  let asked: Array<{ to: string; key: string | undefined }>;
  let reply: (res: http.ServerResponse) => void;
  const configured = new Map<string, any>();
  let reader: CreditReader;

  const real = globalThis.fetch;
  beforeEach(async () => {
    asked = [];
    reply = res => res.end(balances(12.5));
    server = http.createServer((req, res) => {
      asked.push({
        to: `${req.headers['x-meant-for']}${req.url}`,
        key: req.headers.authorization,
      });
      reply(res);
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      const { origin, pathname } = new URL(url);
      return real(`http://127.0.0.1:${port}${pathname}`, {
        ...init,
        headers: { ...init.headers, 'x-meant-for': origin },
      });
    });
    vi.useFakeTimers({ toFake: ['performance', 'Date'] });
    configured.clear();
    configured.set('venice', { type: 'openai-compatible', url: VENICE, api_key: KEY }); // prettier-ignore
    reader = new CreditReader({
      get: id => configured.get(id),
      ids: () => [...configured.keys()],
    });
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  });

  it('reads what Venice tells, at its own address with its own key', async () => {
    reply = res =>
      res.end(balances('12.5', { DIEM: 3, BUNDLED_CREDITS: null }));
    expect(await reader.credit('venice')).toEqual({
      state: 'told',
      amounts: [
        { amount: 12.5, unit: 'USD' },
        { amount: 3, unit: 'DIEM', note: 'for today' },
      ],
      read_at: new Date().toISOString(),
      next_seconds: 300,
    });
    expect(asked).toEqual([
      {
        to: 'https://api.venice.ai/api/v1/api_keys/rate_limits',
        key: `Bearer ${KEY}`,
      },
    ]);
  });

  it('asks once for all who look, and again after 5 minutes', async () => {
    await Promise.all([1, 2, 3].map(() => reader.credit('venice')));
    vi.advanceTimersByTime(299_000);
    expect((await reader.credit('venice')).next_seconds).toBe(1);
    expect(asked).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    await Promise.all([1, 2, 3].map(() => reader.credit('venice')));
    expect(asked).toHaveLength(2);
  });

  it('reads now when asked to, but not on every click', async () => {
    await reader.credit('venice');
    await reader.credit('venice', { again: true });
    expect(asked).toHaveLength(1);
    vi.advanceTimersByTime(10_000);
    await Promise.all(
      [1, 2].map(() => reader.credit('venice', { again: true }))
    );
    expect(asked).toHaveLength(2);
  });

  it('keeps the last amount when a reading fails, and shows no answer or key', async () => {
    const { read_at } = await reader.credit('venice');
    for (const [status, body, problem] of [
      [500, `secret ${KEY}`, 'Venice answered with error 500.'],
      [401, KEY, 'Venice refused the key for this.'],
      [
        200,
        `<html>${KEY}`,
        "Venice gave an answer that the office can't read.",
      ],
      [
        200,
        balances('much'),
        "Venice gave an answer that the office can't read.",
      ],
    ] as const) {
      reply = res => {
        res.statusCode = status;
        res.end(body);
      };
      vi.advanceTimersByTime(300_000);
      const credit = await reader.credit('venice');
      expect(credit).toEqual({
        state: 'told',
        amounts: [{ amount: 12.5, unit: 'USD' }],
        read_at,
        problem,
        next_seconds: 300,
      });
    }
    // A failure is not tried again any sooner
    await reader.credit('venice');
    expect(asked).toHaveLength(5);
  });

  it.each([
    ['{}', '{"data":{"balances":{}}}'],
    ['only null', balances(null, { DIEM: null })],
    ['more digits than a number has', balances('9'.repeat(400))],
    ['a huge answer', balances(1, { more: 'x'.repeat(2_000_000) })],
  ])('makes no amount of an odd answer: %s', async (_, body) => {
    reply = res => res.end(body);
    expect(await reader.credit('venice')).toEqual({
      state: 'unread',
      problem: "Venice gave an answer that the office can't read.",
      next_seconds: 300,
    });
  });

  it('names only the credit that Venice tells, also when it is none', async () => {
    const amounts = async (body: string) => {
      reply = res => res.end(body);
      vi.advanceTimersByTime(300_000);
      return (await reader.credit('venice')).amounts;
    };
    const diem = (amount: number) => ({ amount, unit: 'DIEM', note: 'for today' }); // prettier-ignore
    expect(await amounts(balances(null, { DIEM: 3 }))).toEqual([diem(3)]);
    expect(await amounts(balances(null, { DIEM: 0 }))).toEqual([diem(0)]);
    expect(await amounts(balances(0, { DIEM: 0 }))).toEqual([
      { amount: 0, unit: 'USD' },
    ]);
    expect(await amounts(balances(-1.5))).toEqual([
      { amount: -1.5, unit: 'USD' },
    ]);
  });

  it('follows no redirect with the key', async () => {
    reply = res => {
      res.writeHead(302, { location: '/elsewhere' });
      res.end();
    };
    expect(await reader.credit('venice')).toMatchObject({
      state: 'unread',
      problem: "Venice can't be reached.",
    });
    expect(asked).toHaveLength(1);
  });

  it('gives the last amount while a slow reading goes on', async () => {
    await reader.credit('venice');
    vi.advanceTimersByTime(300_000);
    let answer = () => {};
    reply = res => (answer = () => void res.end(balances(7)));
    // Real timers: it waits 3 seconds
    const slow = await reader.credit('venice');
    expect(slow).toMatchObject({ amounts: [{ amount: 12.5 }], next_seconds: 2 }); // prettier-ignore
    answer();
    expect(await reader.credit('venice')).toMatchObject({
      amounts: [{ amount: 7 }],
    });
    expect(asked).toHaveLength(2);
  });

  it('gives up on a provider that never answers', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    timeout.mockImplementation(() =>
      AbortSignal.abort(new DOMException('late', 'TimeoutError'))
    );
    expect(await reader.credit('venice')).toMatchObject({
      state: 'unread',
      problem: "Venice didn't answer within 10 seconds.",
    });
    expect(timeout).toHaveBeenCalledWith(10_000);
  });

  it('gives up on an answer that never ends, also when the signal is lost', async () => {
    vi.useFakeTimers({
      toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout'],
    });
    // Node may collect the signal of a fetch while its body comes in
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(
      new AbortController().signal
    );
    reply = res => void res.write('{"data":');
    let credit: BackendCredit | undefined;
    void reader.credit('venice').then(found => (credit = found));
    for (let i = 0; i < 2000 && credit === undefined; i++) {
      await new Promise(done => setImmediate(done));
      if (asked.length > 0) vi.advanceTimersByTime(100);
    }
    expect(credit).toMatchObject({
      state: 'unread',
      problem: "Venice didn't answer within 10 seconds.",
    });
  });

  it('forgets the amount of another key', async () => {
    await reader.credit('venice');
    configured.set('venice', { type: 'openai-compatible', url: VENICE, api_key: 'other' }); // prettier-ignore
    reply = res => res.end(balances(1));
    expect(await reader.credit('venice')).toMatchObject({
      amounts: [{ amount: 1 }],
    });
  });

  it('counts what is left at OpenRouter, or says which key would tell', async () => {
    configured.set('router', { type: 'openai-compatible', url: 'https://openrouter.ai/api/v1', api_key: KEY }); // prettier-ignore
    reply = res => res.end('{"data":{"total_credits":20,"total_usage":7.5}}');
    expect(await reader.credit('router')).toMatchObject({
      state: 'told',
      amounts: [{ amount: 12.5, unit: 'USD' }],
    });
    expect(asked[0]!.to).toBe('https://openrouter.ai/api/v1/credits');
    vi.advanceTimersByTime(300_000);
    reply = res => {
      res.statusCode = 403;
      res.end();
    };
    const refused = await reader.credit('router');
    expect(refused).toMatchObject({ state: 'other_key', next_seconds: 300 });
    expect(refused.other_key).toContain('management key');
    expect(refused.amounts).toBeUndefined();
  });

  it.each([
    ['anthropic', { type: 'anthropic' }, 'other_key'],
    ['openai', { type: 'openai' }, 'other_key'],
    ['a proxy', { type: 'anthropic', url: 'https://proxy.example/v1' }, 'not_told'], // prettier-ignore
    ['a lookalike', { type: 'openai-compatible', url: 'https://api.venice.ai.example/v1' }, 'not_told'], // prettier-ignore
    ['ollama', { type: 'ollama' }, 'not_told'],
    ['lmstudio', { type: 'openai-compatible', url: 'http://192.168.1.2:1234/v1' }, 'not_told'], // prettier-ignore
    ['fake', { type: 'fake', script: 'x' }, 'not_told'],
  ])('asks nothing of %s, and says why', async (id, config, state) => {
    configured.set(id, { ...config, api_key: KEY });
    const credit = await reader.credit(id);
    expect(credit.state).toBe(state);
    expect(credit.why).toBeTruthy();
    expect(credit.next_seconds).toBeUndefined();
    expect(credit.links?.length ?? 0).toBe(state === 'other_key' ? 2 : 0);
    expect(asked).toEqual([]);
  });

  it('says that a key is missing, and that a backend is unknown', async () => {
    configured.set('venice', { type: 'openai-compatible', url: VENICE });
    expect(await reader.credit('venice')).toEqual({
      state: 'unread',
      problem: 'The backend has no key.',
    });
    await expect(reader.credit('nothing')).rejects.toThrow('not found');
    expect(asked).toEqual([]);
  });
});

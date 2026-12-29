import { describe, it, expect, vi } from 'vitest';
import type { AddressInfo } from 'net';
import { HttpServer } from '../../src/api/http-server';
import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import { budgetOf } from '@svanschooten/ai-office-cli/budget';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

describe('GET /api/v1/usage', () => {
  const totals = {
    calls: 2,
    requests: 5,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    cost: 0,
  };

  const serve = async () => {
    const report = vi.fn().mockResolvedValue({ totals, groups: [] });
    const { auth, token } = await testAuth();
    const headers = bearer(await token());
    const app = new HttpServer(
      testApiDeps({
        auth,
        daemon: { stop: vi.fn() },
        office: {} as never,
        ceo: {} as never,
        backends: new BackendsStore({ backends: {} }),
        usage: { report },
      })
    ).getApp();
    const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    return {
      report,
      get: (query: string) =>
        fetch(`http://127.0.0.1:${port}/api/v1/usage${query}`, { headers }),
      close: () => new Promise(resolve => server.close(resolve)),
    };
  };

  it('reports usage for a project since a time', async () => {
    const api = await serve();
    try {
      const res = await api.get('?project=p1&since=2026-11-01');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ totals, groups: [] });
      expect(api.report).toHaveBeenCalledWith({
        projectId: 'p1',
        since: '2026-11-01T00:00:00.000Z',
      });

      await api.get('?worker=w1');
      expect(api.report).toHaveBeenLastCalledWith(
        expect.objectContaining({ workerId: 'w1' })
      );

      await api.get('');
      expect(api.report).toHaveBeenLastCalledWith({
        projectId: undefined,
        since: undefined,
      });
    } finally {
      await api.close();
    }
  });

  it('refuses a bad time or a repeated project', async () => {
    const api = await serve();
    try {
      expect((await api.get('?since=yesterday')).status).toBe(400);
      expect((await api.get('?project=a&project=b')).status).toBe(400);
      expect(api.report).not.toHaveBeenCalled();
    } finally {
      await api.close();
    }
  });
});

describe('budget input', () => {
  it('reads the CLI options, with or without the budget prefix', () => {
    expect(budgetOf({ tokens: 5, workerTokens: 2 })).toEqual({
      tokens: 5,
      workerTokens: 2,
    });
    expect(budgetOf({ budgetCost: 1 }, 'budget')).toEqual({ cost: 1 });
    expect(budgetOf({})).toBeUndefined();
  });
});

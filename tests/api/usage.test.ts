import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import { parseBudget } from '../../src/api/budget-body';
import { UsageResource } from '../../src/api/resources/UsageResource';
import { budgetOf } from '../../src/cli/budget';

describe('GET /api/v1/usage', () => {
  const serve = async () => {
    const report = vi
      .fn()
      .mockResolvedValue({ totals: { calls: 2 }, groups: [] });
    const app = express();
    app.use('/api/v1/usage', new UsageResource({ report }).getRouter());
    const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    return {
      report,
      get: (query: string) =>
        fetch(`http://127.0.0.1:${port}/api/v1/usage${query}`),
      close: () => new Promise(resolve => server.close(resolve)),
    };
  };

  it('reports usage for a project since a time', async () => {
    const api = await serve();
    try {
      const res = await api.get('?project=p1&since=2026-11-01');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ totals: { calls: 2 }, groups: [] });
      expect(api.report).toHaveBeenCalledWith({
        projectId: 'p1',
        since: '2026-11-01T00:00:00.000Z',
      });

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
  it('takes positive limits only', () => {
    expect(parseBudget({ tokens: 10, cost: 0.5, workerTokens: 3 })).toEqual({
      tokens: 10,
      cost: 0.5,
      workerTokens: 3,
    });
    for (const bad of [
      {},
      [],
      null,
      { tokens: 0 },
      { tokens: 1.5 },
      { cost: '1' },
      { warned: true },
    ]) {
      expect(() => parseBudget(bad)).toThrow('Validation failed');
    }
  });

  it('reads the CLI options, with or without the budget prefix', () => {
    expect(budgetOf({ tokens: 5, workerTokens: 2 })).toEqual({
      tokens: 5,
      workerTokens: 2,
    });
    expect(budgetOf({ budgetCost: 1 }, 'budget')).toEqual({ cost: 1 });
    expect(budgetOf({})).toBeUndefined();
  });
});

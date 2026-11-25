import { describe, it, expect } from 'vitest';
import { parseBudget } from '../../src/api/budget-body';
import { budgetOf } from '../../src/cli/budget';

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

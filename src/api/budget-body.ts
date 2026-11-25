import { ValidationError } from '../core/errors';
import type { ProjectBudget } from '../core/types';

const LIMITS = ['tokens', 'cost', 'workerTokens'] as const;

/** The budget in a request body: positive numbers, no other fields. */
export function parseBudget(value: unknown): ProjectBudget {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ValidationError('budget', 'must be an object');
  }
  const budget: ProjectBudget = {};
  for (const [key, amount] of Object.entries(value)) {
    const limit = LIMITS.find(l => l === key);
    if (limit === undefined) {
      throw new ValidationError(key, `is not a limit (${LIMITS.join(', ')})`);
    }
    const valid =
      typeof amount === 'number' &&
      Number.isFinite(amount) &&
      amount > 0 &&
      (limit === 'cost' || Number.isInteger(amount));
    if (!valid) {
      throw new ValidationError(
        limit,
        limit === 'cost'
          ? 'must be a positive number'
          : 'must be a positive integer'
      );
    }
    budget[limit] = amount;
  }
  if (Object.keys(budget).length === 0) {
    throw new ValidationError('budget', 'names no limit');
  }
  return budget;
}

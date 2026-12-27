import { Command, InvalidArgumentError } from 'commander';
import type { ProjectBudget } from '@svanschooten/ai-office-core/types';
import type { Usage } from './api/client';

/** The `--tokens`, `--cost` and `--worker-tokens` options. */
export function budgetOptions(command: Command, prefix = ''): Command {
  return command
    .option(
      `--${prefix}tokens <number>`,
      'Token budget of the project',
      positive
    )
    .option(`--${prefix}cost <dollars>`, 'Cost budget of the project', positive)
    .option(
      `--${prefix}worker-tokens <number>`,
      'Token budget of each worker in it',
      positive
    );
}

/** The budget those options ask for, if any. */
export function budgetOf(
  options: Record<string, unknown>,
  prefix: '' | 'budget' = ''
): ProjectBudget | undefined {
  const read = (name: string) => {
    const key =
      prefix === ''
        ? name
        : `${prefix}${name.charAt(0).toUpperCase()}${name.slice(1)}`;
    return options[key] as number | undefined;
  };
  const budget: ProjectBudget = {};
  const tokens = read('tokens');
  const cost = read('cost');
  const workerTokens = read('workerTokens');
  if (tokens !== undefined) budget.tokens = tokens;
  if (cost !== undefined) budget.cost = cost;
  if (workerTokens !== undefined) budget.workerTokens = workerTokens;
  return Object.keys(budget).length === 0 ? undefined : budget;
}

/** Lines such as `project tokens: 120 of 1000`. */
export function spendLines(report: Usage): string[] {
  const { totals, budget } = report;
  const lines = [
    `Spent: ${totals.inputTokens + totals.outputTokens} tokens, $${totals.cost.toFixed(4)} in ${totals.calls} calls (${totals.requests} requests)`,
  ];
  for (const spend of budget?.spent ?? []) {
    const who = spend.workerId === undefined ? '' : ` (${spend.workerId})`;
    const used = spend.scope.endsWith('cost')
      ? `$${spend.used.toFixed(4)} of $${spend.limit}`
      : `${spend.used} of ${spend.limit}`;
    lines.push(`${spend.scope}${who}: ${used}`);
  }
  return lines;
}

export function positive(value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    throw new InvalidArgumentError('must be a positive number');
  }
  return n;
}

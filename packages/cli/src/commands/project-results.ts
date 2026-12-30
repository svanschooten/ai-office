import type { Command } from 'commander';
import type { ProjectResult } from '@svanschooten/ai-office-contract';
import type { Runner } from '../action';
import type { CommandContext } from '../context';
import { printable, table } from '../format';

function duration(ms: number | null): string {
  if (ms === null) return '-';
  if (ms > 0 && ms < 1_000) return '<1s';
  const seconds = Math.floor(ms / 1_000);
  const units = [
    [Math.floor(seconds / 86_400), 'd'],
    [Math.floor(seconds / 3_600) % 24, 'h'],
    [Math.floor(seconds / 60) % 60, 'm'],
    [seconds % 60, 's'],
  ] as const;
  return (
    units
      .filter(([n]) => n > 0)
      .map(([n, unit]) => `${n}${unit}`)
      .join(' ') || '0s'
  );
}

function row({
  name,
  completedAt,
  elapsedMs,
  activeMs,
  totals,
  models,
}: ProjectResult) {
  const unpriced = models.reduce((sum, m) => sum + m.unpricedCalls, 0);
  const knownCost = `$${totals.cost.toFixed(4)}`;
  const cost =
    unpriced === 0
      ? knownCost
      : unpriced === totals.calls
        ? 'Unknown'
        : `${knownCost} + unknown`;
  return {
    Name: printable(name),
    Completed: completedAt ?? '-',
    'Total time': duration(elapsedMs),
    'At work': duration(activeMs),
    Cost: cost,
    Tokens: totals.inputTokens + totals.outputTokens,
    Models:
      models
        .map(
          m =>
            `${printable(m.backend)}/${printable(m.model)}${m.unpricedCalls > 0 ? ' (unpriced)' : ''}`
        )
        .join(', ') || '-',
  };
}

export function registerProjectResults(project: Command, run: Runner): void {
  project
    .command('results')
    .description('Compare completed projects by time, cost, tokens and models')
    .option('--all', 'Include completed small jobs and routine runs')
    .action(
      run.action(
        async (context: CommandContext, options: { all?: boolean }) => {
          const { items } = await context.client.getProjectsResults(
            options.all === true ? { all: 'true' } : undefined
          );
          return {
            data: items,
            text:
              items.length === 0
                ? 'No completed projects found.'
                : table(items.map(row)),
          };
        }
      )
    );
}

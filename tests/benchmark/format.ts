/** Names and numbers of the benchmark, as people read them. */
import type {
  BenchmarkResult,
  BenchmarkTest,
} from '@svanschooten/ai-office-core/benchmarks';

export const TEST_NAMES: Record<BenchmarkTest, string> = {
  haiku: 'Haiku',
  library: 'Code library',
  announcement: 'Announcement',
  hours: 'Script and report',
  'release-notes': 'Release notes',
  website: 'Website',
};

export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return `${seconds} s`;
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function thousands(n: number): string {
  if (n < 1000) return String(n);
  return n < 999_500
    ? `${Math.round(n / 1000)}k`
    : `${(n / 1_000_000).toFixed(2)}M`;
}

export const money = (cost: number | undefined) =>
  cost === undefined ? '–' : `$${cost.toFixed(cost < 0.1 ? 3 : 2)}`;

/** What did the tests: a model, or in a swap a model and another. */
export function modelsOf({ model, own, swap }: BenchmarkResult): string {
  const base = own === true ? `own office (${model})` : model;
  return swap === undefined
    ? base
    : `${base}, with ${swap.model} as ${swap.position}`;
}

/** Where a result came from. */
export function madeOn(result: BenchmarkResult): string {
  return result.runs === 'hosted'
    ? [result.server ?? 'a provider', result.hardware]
        .filter(part => part !== undefined)
        .join(', ')
    : [result.server, result.hardware ?? 'hardware not given']
        .filter(part => part !== undefined)
        .join(', ');
}

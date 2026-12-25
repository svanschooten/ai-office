/** Benchmark results as the page shows them: by version of the tests, then by test. */
import type { Benchmark, BenchmarkTest } from '@ai-office/contract';

export const TESTS: readonly { id: BenchmarkTest['test']; name: string; what: string }[] = [
  { id: 'haiku', name: 'Haiku', what: 'A haiku about a dragon and math.' },
  { id: 'everything', name: 'Everything', what: 'Four small projects, with code, documents and a report.' },
  { id: 'website', name: 'Website', what: 'A one-page website, made by a team of six.' },
];

/** What one result did in one test. */
export interface Row {
  result: Benchmark;
  test: BenchmarkTest;
}

export interface VersionGroup {
  version: number;
  tests: { id: BenchmarkTest['test']; name: string; what: string; rows: Row[] }[];
}

/** The newest version first; tests nobody ran are left out. */
export function byVersion(results: readonly Benchmark[]): VersionGroup[] {
  const versions = [...new Set(results.map(r => r.version))].sort((a, b) => b - a);
  return versions.map(version => ({
    version,
    tests: TESTS.map(test => ({
      ...test,
      rows: results
        .filter(r => r.version === version)
        .flatMap(result => {
          const own = result.tests.find(t => t.test === test.id);
          return own === undefined ? [] : [{ result, test: own }];
        }),
    })).filter(test => test.rows.length > 0),
  }));
}

/** `46 min`, `2 h 5 min`. */
export function duration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Where the model ran, for people. */
export function ranOn({ runs, server, hardware }: Benchmark): string {
  if (runs === 'hosted') return server ?? 'A provider';
  return [server, hardware ?? 'hardware not given'].filter(part => part !== undefined).join(', ');
}

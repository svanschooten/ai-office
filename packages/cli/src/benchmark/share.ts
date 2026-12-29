/**
 * `ai-office benchmark share`: everything of a result that others get to see,
 * and how to send it. In the source of AI.Office it also puts the result with
 * the published ones, ready for a pull request.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  type BenchmarkResult,
  getBenchmarksDir,
  PUBLISHED_BENCHMARKS_DIR,
  readBenchmarks,
} from '@svanschooten/ai-office-core/benchmarks';
import { packageRoot } from '@svanschooten/ai-office-core/config/defaults';
import { commit } from './measure';
import { positionFiles } from './positions';
import { Refused } from './swap';

const FORM =
  'https://github.com/svanschooten/ai-office/issues/new?template=benchmark.yml';

export interface Shared {
  result: BenchmarkResult;
  file: string;
  /** Where it was put, in the source of AI.Office. */
  published?: string;
  text: string[];
}

export function shareBenchmark(
  id: string,
  home: string,
  /** The folder of the published results, to put it in; none when installed. */
  published: string | null = commit() === undefined
    ? null
    : PUBLISHED_BENCHMARKS_DIR
): Shared {
  const own = getBenchmarksDir(home);
  const { results } = readBenchmarks(own);
  const result = results.find(found => found.id === id);
  if (result === undefined) {
    throw new Refused(
      `No valid result "${id}" in ${own}. There ${results.length === 0 ? 'are none' : `are: ${results.map(r => r.id).join(', ')}`}`
    );
  }
  const name = `${id}.json`;
  const file = path.join(own, name);
  const shipped = positionFiles(packageRoot());
  const made = (result.team ?? [])
    .map(({ position }) => position)
    .filter(position => !shipped.has(position));
  const base = result.swap?.against;
  const alone =
    base !== undefined &&
    !fs.existsSync(path.join(PUBLISHED_BENCHMARKS_DIR, `${base}.json`));
  if (published !== null) {
    fs.copyFileSync(file, path.join(published, name));
  }
  return {
    result,
    file,
    ...(published === null ? {} : { published: path.join(published, name) }),
    text: [
      'This is everything that is shared:',
      '',
      JSON.stringify(result, null, 2),
      '',
      ...(made.length === 0
        ? []
        : [
            `Positions you made yourself are shared by name: ${made.join(', ')}. What they say is not.`,
            '',
          ]),
      ...(alone
        ? [
            `Its base run is not shared yet, and it says little without: share that too, with ai-office benchmark share ${base}`,
            '',
          ]
        : []),
      ...(published === null
        ? [`Nothing was sent. To share it, paste ${file} in the form at`, FORM]
        : [
            `It is now in packages/core/benchmarks/${name}. To send it:`,
            '  npm run generate:docs',
            `  git switch -c benchmark/${id}`,
            '  git add packages/core/benchmarks docs/benchmarks.md',
            `  git commit -m "docs: benchmark of ${result.model.replace(/[^\w ./:-]/g, '')}"`,
            'and open a pull request. Without git: paste it in the form at',
            FORM,
          ]),
    ],
  };
}

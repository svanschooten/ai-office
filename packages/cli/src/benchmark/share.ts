/**
 * `ai-office benchmark share`: everything of a result that others get to see,
 * and how to send it. In the source of AI.Office it also puts the result with
 * the project's own, ready for a pull request.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  type BenchmarkResult,
  getBenchmarksDir,
  listBenchmarks,
  PUBLISHED_BENCHMARKS_DIR,
  readBenchmarks,
} from '@svanschooten/ai-office-core/benchmarks';
import {
  type BenchmarkShare,
  shareOf,
} from '@svanschooten/ai-office-core/benchmark-sharing';
import { isAtWork } from '@svanschooten/ai-office-daemon/runtime/benchmark-runs';
import { commit } from './measure';
import { modelsOf } from './format';
import { Refused } from './swap';

export interface Shared {
  shares: (BenchmarkShare & {
    result: BenchmarkResult;
    file: string;
    /** Where it was put, in the source of AI.Office. */
    published?: string;
  })[];
  /** Of the pull request. */
  title: string;
  text: string[];
}

/** Your own results that nobody else can see yet, the newest first. */
export const unshared = (home: string): BenchmarkResult[] =>
  listBenchmarks(home)
    .entries.filter(({ source }) => source === 'own')
    .map(({ result }) => result);

export async function shareBenchmarks(
  ids: readonly string[],
  home: string,
  /** The folder of the project's own results, to put it in; none when installed. */
  published: string | null = commit() === undefined
    ? null
    : PUBLISHED_BENCHMARKS_DIR
): Promise<Shared> {
  const own = getBenchmarksDir(home);
  const { results } = readBenchmarks(own);
  const chosen = [...new Set(ids)].map(id => {
    const result = results.find(found => found.id === id);
    if (result === undefined) {
      throw new Refused(
        `No valid result "${id}" in ${own}. There ${results.length === 0 ? 'are none' : `are: ${results.map(r => r.id).join(', ')}`}`
      );
    }
    return result;
  });
  for (const { id } of chosen) {
    if (await isAtWork(home, id)) {
      throw new Refused(`${id} is still running: share it when it is done`);
    }
  }
  const known = new Set([
    ...listBenchmarks(home)
      .entries.filter(({ source }) => source === 'published')
      .map(({ result }) => result.id),
    // Shared together with it
    ...ids,
  ]);
  const shares = chosen.map(result => {
    const { fileName } = shareOf(result, known);
    const file = path.join(own, fileName);
    if (published !== null) {
      fs.copyFileSync(file, path.join(published, fileName));
    }
    return {
      ...shareOf(result, known),
      result,
      file,
      ...(published === null
        ? {}
        : { published: path.join(published, fileName) }),
    };
  });
  const names = chosen
    .map(result => modelsOf(result).replace(/[^\w ,()./:-]/g, ''))
    .join(' and ');
  const title = `docs: benchmark of ${names}`.slice(0, 200);
  return {
    shares,
    title,
    text: [
      'This is everything that is shared:',
      '',
      ...shares.flatMap(({ content, positions, missingBase }) => [
        content,
        ...(positions.length === 0
          ? []
          : [
              `Positions you made yourself are shared by name: ${positions.join(', ')}. What they say is not.`,
              '',
            ]),
        ...(missingBase === undefined
          ? []
          : [
              `Its base run is not shared yet, and has to be there too: give both, ${missingBase} first`,
              '',
            ]),
      ]),
      ...(published === null
        ? forOthers(shares)
        : inSource(shares, ids[0]!, title)),
    ],
  };
}

const forOthers = (shares: Shared['shares']): string[] => [
  'Nothing was sent. When you have read it, share it in one of these ways:',
  '',
  "With GitHub's command gh, which makes the pull request for you:",
  `  ai-office benchmark share ${shares.map(({ id }) => id).join(' ')} --pull-request`,
  '',
  'In your browser: paste the file there, and GitHub makes the pull request:',
  ...shares.flatMap(({ file, newFileUrl }) => [`  ${file}`, `  ${newFileUrl}`]),
  ...(shares.every(({ formUrl }) => formUrl !== undefined)
    ? [
        '',
        'Without a pull request: paste it in the form at',
        `  ${shares[0]!.formUrl}`,
      ]
    : []),
];

const inSource = (
  shares: Shared['shares'],
  id: string,
  title: string
): string[] => [
  `It is now in packages/core/benchmarks/, with the project's own: ${shares.map(({ fileName }) => fileName).join(', ')}. To send it:`,
  '  npm run generate:docs',
  `  git switch -c benchmark/${id}`,
  '  git add packages/core/benchmarks docs/benchmarks.md',
  `  git commit -m "${title}"`,
  'and open a pull request.',
];

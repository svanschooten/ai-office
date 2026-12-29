/**
 * Put one of your results with the published ones, ready for a pull request.
 *
 *   npm run benchmark:share -- <id>
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  getBenchmarksDir,
  PUBLISHED_BENCHMARKS_DIR,
  readBenchmarks,
} from '@svanschooten/ai-office-core/benchmarks';
import { positionFiles } from './positions';

const SHIPPED = path.resolve(__dirname, '../../packages/core');

const say = (text: string) => void process.stdout.write(`${text}\n`);
const id = process.argv[2];
const { results } = readBenchmarks(getBenchmarksDir());
const result = results.find(found => found.id === id);
if (result === undefined) {
  process.stderr.write(
    `${id === undefined ? 'Which one?' : `No valid result "${id}".`} In ${getBenchmarksDir()} there ${results.length === 0 ? 'are none' : `are: ${results.map(r => r.id).join(', ')}`}\n`
  );
  process.exit(1);
}
const name = `${result.id}.json`;
fs.copyFileSync(
  path.join(getBenchmarksDir(), name),
  path.join(PUBLISHED_BENCHMARKS_DIR, name)
);
const base = result.swap?.against;
if (
  base !== undefined &&
  !fs.existsSync(path.join(PUBLISHED_BENCHMARKS_DIR, `${base}.json`))
) {
  say(`Its base run is not shared yet, and it says little without: share that too, with
  npm run benchmark:share -- ${base}
`);
}
const shipped = positionFiles(SHIPPED);
const made = (result.team ?? [])
  .map(({ position }) => position)
  .filter(position => !shipped.has(position));
if (made.length > 0) {
  say(`Positions you made yourself are shared by name: ${made.join(', ')}. What they say is not.
`);
}
say(`This is everything that is shared:

${JSON.stringify(result, null, 2)}

It is now in packages/core/benchmarks/${name}. To send it:
  npm run generate:docs
  git switch -c benchmark/${result.id}
  git add packages/core/benchmarks docs/benchmarks.md
  git commit -m "docs: benchmark of ${result.model.replace(/[^\w ./:-]/g, '')}"
and open a pull request. Without git: paste it in the form at
https://github.com/svanschooten/ai-office/issues/new?template=benchmark.yml`);

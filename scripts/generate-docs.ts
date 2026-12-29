/**
 * Writes `docs/cli.md`, `docs/api.md` and `docs/benchmarks.md` with its graph. With `--check` it only fails if a
 * committed file is out of date.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  ofEra,
  PUBLISHED_BENCHMARKS_DIR,
  readBenchmarks,
} from '@svanschooten/ai-office-core/benchmarks';
import { comparisonChart } from '../packages/cli/src/benchmark/chart';
import { comparisonPage, isBase } from '../packages/cli/src/benchmark/report';
import { apiReference, cliReference } from './reference-docs';

const { results, invalid } = readBenchmarks(PUBLISHED_BENCHMARKS_DIR);
if (invalid.length > 0) {
  for (const { file, error } of invalid) {
    process.stderr.write(`${file}: ${error}\n`);
  }
  process.exit(1);
}

const current = ofEra(results, 'current').filter(isBase);
const files = {
  'docs/cli.md': cliReference(),
  'docs/api.md': apiReference(),
  'docs/benchmarks.md': comparisonPage(results),
  'docs/images/benchmarks-light.svg': comparisonChart(current, 'light'),
  'docs/images/benchmarks-dark.svg': comparisonChart(current, 'dark'),
};

const check = process.argv.includes('--check');
for (const [name, text] of Object.entries(files)) {
  const file = path.join(process.cwd(), name);
  if (!check) {
    fs.writeFileSync(file, text);
  } else if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
    process.stderr.write(
      `${name} is out of date: run \`npm run generate:docs\`\n`
    );
    process.exit(1);
  }
}

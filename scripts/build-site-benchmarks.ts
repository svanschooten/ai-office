/**
 * The data of the website's benchmarks page, beside the page itself in
 * `clients/web/dist-site`: every result in the repository in one file, which
 * offices fetch too, and the same summed up as the daemon gives it to clients.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  type BenchmarkEntry,
  listBenchmarks,
  readBenchmarks,
  SHARED_BENCHMARKS_URL,
  toShared,
} from '@svanschooten/ai-office-core/benchmarks';
import { CONTRIBUTED_BENCHMARKS_DIR } from './check-shared-benchmarks';
import { benchmarkResource } from '../packages/daemon/src/api/routes/benchmarks';

const out = path.resolve(__dirname, '../clients/web/dist-site');
// No home: only what the repository has
const project = listBenchmarks(path.join(out, 'none'));
const others = readBenchmarks(CONTRIBUTED_BENCHMARKS_DIR);
const invalid = [...project.invalid, ...others.invalid];
if (invalid.length > 0) {
  for (const { file, error } of invalid) {
    process.stderr.write(`${file}: ${error}\n`);
  }
  process.exit(1);
}
const entries = [
  ...project.entries,
  ...others.results.map((result): BenchmarkEntry => ({
    result,
    source: 'published',
  })),
].sort((a, b) => b.result.startedAt.localeCompare(a.result.startedAt));

const write = (name: string, content: unknown) =>
  fs.writeFileSync(path.join(out, name), `${JSON.stringify(content)}\n`);
write(
  path.basename(SHARED_BENCHMARKS_URL),
  toShared(entries.map(({ result }) => result))
);
write(
  'page.json',
  entries.map(entry => benchmarkResource(entry, entries))
);
process.stdout.write(`${entries.length} results in ${out}\n`);

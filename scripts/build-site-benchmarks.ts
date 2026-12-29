/**
 * The data of the website's benchmarks page, beside the page itself in
 * `clients/web/dist-site`: every result in the repository in one file, which
 * offices fetch too, and the same summed up as the daemon gives it to clients.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  listBenchmarks,
  PUBLISHED_BENCHMARKS_DIR,
  SHARED_BENCHMARKS_URL,
  toShared,
} from '@svanschooten/ai-office-core/benchmarks';
import { benchmarkResource } from '../packages/daemon/src/api/routes/benchmarks';

const out = path.resolve(__dirname, '../clients/web/dist-site');
// No home: only what the repository has
const { entries, invalid } = listBenchmarks(
  path.join(out, 'none'),
  PUBLISHED_BENCHMARKS_DIR
);
if (invalid.length > 0) {
  for (const { file, error } of invalid) {
    process.stderr.write(`${file}: ${error}\n`);
  }
  process.exit(1);
}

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

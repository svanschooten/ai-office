/**
 * Checks a change that adds benchmark results of others, in `benchmarks/`:
 *
 *   tsx scripts/check-shared-benchmarks.ts <base> [--maintainer]
 *
 * Nobody can tell whether a result is true. This tells that it is one, that it
 * is new, and that nothing else came with it. With `--maintainer` a result may
 * also be changed or taken away, beside other changes.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import {
  type BenchmarkResult,
  BenchmarkResultSchema,
  type BenchmarkRun,
  eraOf,
  PUBLISHED_BENCHMARKS_DIR,
  readBenchmarks,
} from '@svanschooten/ai-office-core/benchmarks';

const FOLDER = 'benchmarks/';
const root = path.resolve(__dirname, '..');
/** The results of others: on the website, and not in the npm package. */
export const CONTRIBUTED_BENCHMARKS_DIR = path.join(root, FOLDER);

/** A full set of three rounds takes about 200 kB. */
const MAX_BYTES = 1_000_000;

export interface Change {
  /** As git names it: `A` for added, `M`, `D`, `T`. */
  status: string;
  file: string;
  /** What git keeps it as: `100644` for a plain file. */
  mode: string;
}

/** What is wrong with a change, a line each; none when it is fine. */
export function checkShared(
  changes: readonly Change[],
  options: {
    maintainer: boolean;
    read: (file: string) => Buffer;
    /** All results in the repository, those of this change included. */
    results: readonly BenchmarkResult[];
    now?: Date;
  }
): string[] {
  const shared = changes.filter(({ file }) => file.startsWith(FOLDER));
  if (shared.length === 0) return [];
  const problems: string[] = [];
  if (!options.maintainer) {
    for (const { status, file } of changes) {
      if (!file.startsWith(FOLDER)) {
        problems.push(
          `${file}: a pull request with results changes nothing else`
        );
      } else if (status !== 'A') {
        problems.push(`${file}: only new results, without changing others`);
      }
    }
  }
  for (const { status, file, mode } of shared) {
    if (status === 'D') continue;
    // The folder says itself what belongs in it
    if (options.maintainer && file === `${FOLDER}README.md`) continue;
    for (const problem of checkFile(file, mode, options)) {
      problems.push(`${file}: ${problem}`);
    }
  }
  return problems;
}

/**
 * Characters that steer a terminal or reorder what is shown: every office
 * gets these results, and prints them.
 */
const HIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

/** The first text in a result that holds one, by its place. */
function hiddenIn(value: unknown, at: string[] = []): string | undefined {
  if (typeof value === 'string') {
    // What a model wrote can have lines
    const text = at.at(-1) === 'text' ? value.replace(/\r?\n|\t/g, '') : value;
    return HIDDEN.test(text) ? at.join('.') : undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, own] of Object.entries(value)) {
    const found = hiddenIn(own, [...at, key]);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Counts of which a part is more than the whole. */
function impossible({
  checks,
  tokens,
  toolCalls,
  positions = [],
}: BenchmarkRun): string[] {
  const all = [{ tokens, toolCalls }, ...positions];
  return [
    ...(checks.passed + checks.failed.length > checks.total ? ['checks'] : []),
    ...(all.some(own => own.tokens.cached > own.tokens.input)
      ? ['cached tokens']
      : []),
    ...([
      ...all.map(own => own.toolCalls),
      ...positions.flatMap(own => Object.values(own.tools)),
    ].some(({ total, failed }) => failed > total)
      ? ['failed tool calls']
      : []),
  ];
}

function checkFile(
  file: string,
  mode: string,
  {
    read,
    results,
    now = new Date(),
  }: {
    read: (file: string) => Buffer;
    results: readonly BenchmarkResult[];
    now?: Date;
  }
): string[] {
  const name = file.slice(FOLDER.length);
  if (name.includes('/') || !name.endsWith('.json')) {
    return [`a result is a .json file right in ${FOLDER}`];
  }
  if (mode !== '100644') return ['is not a plain file'];
  const content = read(file);
  if (content.length > MAX_BYTES) {
    return [
      `is ${Math.ceil(content.length / 1000)} kB; at most ${MAX_BYTES / 1000}`,
    ];
  }
  let json: unknown;
  try {
    json = JSON.parse(content.toString('utf8'));
  } catch {
    return ['is not JSON'];
  }
  const parsed = BenchmarkResultSchema.safeParse(json);
  if (!parsed.success) {
    return parsed.error.issues
      .slice(0, 5)
      .map(issue => `${issue.path.join('.') || 'the file'}: ${issue.message}`);
  }
  const result = parsed.data;
  const problems: string[] = [];
  if (`${result.id}.json` !== name) {
    problems.push(`its id is ${result.id}, which has to be the file's name`);
  }
  if (new Date(result.startedAt).getTime() > now.getTime() + 86_400_000) {
    problems.push('it began in the future');
  }
  const hidden = hiddenIn(result);
  if (hidden !== undefined) {
    problems.push(`${hidden}: has characters that can't be seen`);
  }
  for (const run of result.results) {
    for (const what of impossible(run)) {
      problems.push(
        `${run.test}, round ${run.round}: more ${what} than there were`
      );
    }
    if (eraOf(run) === 'newer') {
      problems.push(`${run.test} has version ${run.version}, not known here`);
    }
  }
  const runs = result.results.map(run => `${run.test} ${run.round}`);
  if (new Set(runs).size < runs.length) {
    problems.push('it has a round of a test twice');
  }
  const same = JSON.stringify(result.results);
  if (results.filter(other => other.id === result.id).length > 1) {
    problems.push('there is a result with this id already');
  } else {
    const twin = results.find(
      other => other.id !== result.id && JSON.stringify(other.results) === same
    );
    if (twin !== undefined) problems.push(`it is the same as ${twin.id}`);
  }
  const base = result.swap?.against;
  if (base !== undefined && !results.some(other => other.id === base)) {
    problems.push(`its base run ${base} is not shared; add that too`);
  }
  return problems;
}

/** The changes since the branch left `base`; a rename is a removal and a new file. */
function changesSince(base: string): Change[] {
  const out = execFileSync(
    'git',
    ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', `${base}...HEAD`],
    { cwd: root, encoding: 'utf8', maxBuffer: 50_000_000 }
  ).split('\0');
  const changes: Change[] = [];
  for (let i = 0; i + 1 < out.length; i += 2) {
    const [, mode = '', , , status = ''] = (out[i] ?? '').split(' ');
    changes.push({ status, mode, file: out[i + 1] ?? '' });
  }
  return changes;
}

if (require.main === module) {
  const [base = 'origin/master'] = process.argv
    .slice(2)
    .filter(arg => !arg.startsWith('--'));
  const problems = checkShared(changesSince(base), {
    maintainer: process.argv.includes('--maintainer'),
    read: file => fs.readFileSync(path.join(root, file)),
    results: [PUBLISHED_BENCHMARKS_DIR, CONTRIBUTED_BENCHMARKS_DIR].flatMap(
      dir => readBenchmarks(dir).results
    ),
  });
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  if (problems.length > 0) process.exit(1);
  process.stdout.write('The shared results are fine.\n');
}

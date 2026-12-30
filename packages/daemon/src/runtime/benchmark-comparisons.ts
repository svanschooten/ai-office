/**
 * Results of the benchmark side by side, without their names until the user
 * has said which is better. The work itself is in the folder of its run; what
 * the user said is in one file beside the results, so it is in a backup too.
 */
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  BENCHMARK_TESTS,
  type BenchmarkEntry,
  type BenchmarkTest,
  COMPARISONS_FILE,
  eraOf,
  getBenchmarksDir,
  RUN_WORK_FOLDER,
} from '@svanschooten/ai-office-core/benchmarks';
import {
  type Candidate,
  type ComparedSide,
  type Comparison,
  ComparisonsFileSchema,
  madeBy,
  nextPair,
  pairsLeft,
  tallyOf,
  type Verdict,
} from '@svanschooten/ai-office-core/benchmark-comparisons';
import { writeFileAtomic } from '@svanschooten/ai-office-core/config/yaml-edit';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';

/** What is shown of a text; a picture is at most 4 MB when it is made. */
const MAX_TEXT = 200_000;
const MAX_PICTURE = 5_000_000;
const MAX_FILES = 100;

export type Side = 'a' | 'b';
export interface WorkFile {
  path: string;
  kind: 'text' | 'picture';
  bytes: number;
}
/** A file, or the text that is in the result itself. */
type Work = WorkFile & ({ file: string } | { text: string });

export interface BenchmarkComparisonsDeps {
  home: string;
  /** All results the office has. */
  entries: () => Promise<BenchmarkEntry[]>;
  random?: () => number;
}

export class BenchmarkComparisons {
  constructor(private readonly deps: BenchmarkComparisonsDeps) {}

  /** What was judged, and how much there is to judge. */
  async list() {
    const comparisons = this.read();
    const judged = comparisons
      .filter(own => own.verdict !== undefined)
      .sort((a, b) => b.judgedAt!.localeCompare(a.judgedAt!));
    const left = pairsLeft(await this.candidates(), comparisons);
    const tests = BENCHMARK_TESTS.map(test => {
      const own = judged.filter(one => one.test === test);
      return {
        test,
        judged: own.length,
        left: left.filter(([a]) => a.test === test).length,
        models: tallyOf(own),
      };
    });
    return {
      models: tallyOf(judged),
      tests: tests.filter(own => own.judged + own.left > 0),
      judged,
    };
  }

  /** The pair that waits for a verdict, or else a new one. */
  async next(test?: BenchmarkTest) {
    const candidates = (await this.candidates()).filter(
      own => test === undefined || own.test === test
    );
    const has = (side: ComparedSide, of: Comparison) =>
      candidates.some(
        own =>
          own.test === of.test &&
          own.version === of.version &&
          own.result === side.result &&
          own.round === side.round
      );
    const comparisons = this.read();
    const open = comparisons.find(
      own => own.verdict === undefined && has(own.a, own) && has(own.b, own)
    );
    if (open !== undefined) return this.blind(open);
    const pair = nextPair(candidates, comparisons, this.deps.random);
    if (pair === undefined) return undefined;
    const [a, b] = pair.map(({ result, round, model }) => ({
      result,
      round,
      model,
    })) as [ComparedSide, ComparedSide];
    const { version } = pair[0];
    const made: Comparison = {
      id: randomUUID(),
      test: pair[0].test,
      version,
      a,
      b,
    };
    // One that waits for each test at most
    this.save([
      ...comparisons.filter(
        own => own.verdict !== undefined || own.test !== made.test
      ),
      made,
    ]);
    return this.blind(made);
  }

  /** One file of A or B. */
  async file(id: string, side: Side, name: string) {
    const comparison = this.get(id);
    const found = (await this.workOf(comparison.test, comparison[side])).find(
      own => own.path === name
    );
    if (found === undefined) throw new NotFoundError('File', name);
    const { path: at, kind, bytes } = found;
    if ('text' in found) return { path: at, kind, bytes, content: found.text };
    const most = kind === 'picture' ? MAX_PICTURE : MAX_TEXT;
    const content = readStart(found.file, most);
    return {
      path: at,
      kind,
      bytes,
      content: content.toString(kind === 'picture' ? 'base64' : 'utf8'),
      ...(bytes > most ? { cut: true } : {}),
    };
  }

  /** From now on it is told what made them. Can be changed later. */
  judge(id: string, verdict: Verdict): Comparison {
    const judged: Comparison = {
      ...this.get(id),
      verdict,
      judgedAt: new Date().toISOString(),
    };
    this.save(this.read().map(own => (own.id === id ? judged : own)));
    return judged;
  }

  private async blind({ id, test, a, b }: Comparison) {
    const shown = async (side: ComparedSide) =>
      (await this.workOf(test, side)).map(({ path: at, kind, bytes }) => ({
        path: at,
        kind,
        bytes,
      }));
    return { id, test, a: await shown(a), b: await shown(b) };
  }

  private get(id: string): Comparison {
    const found = this.read().find(own => own.id === id);
    if (found === undefined) throw new NotFoundError('Comparison', id);
    return found;
  }

  /** Every round of the tests as they are now, that left something to see. */
  private async candidates(): Promise<Candidate[]> {
    return (await this.deps.entries()).flatMap(({ result }) =>
      result.results
        .filter(
          run =>
            eraOf(run) === 'current' &&
            (run.text !== undefined ||
              this.filesOf(run.test, result.id, run.round).length > 0)
        )
        .map(({ test, version, round }) => ({
          test,
          version,
          result: result.id,
          round,
          model: madeBy(result),
        }))
    );
  }

  private async workOf(
    test: BenchmarkTest,
    { result: id, round }: ComparedSide
  ): Promise<Work[]> {
    const run = (await this.deps.entries())
      .find(({ result }) => result.id === id)
      ?.result.results.find(own => own.test === test && own.round === round);
    if (run?.text === undefined) return this.filesOf(test, id, round);
    // The same for all, also for those whose files aren't here
    return [
      {
        path: `${test}.md`,
        kind: 'text',
        bytes: Buffer.byteLength(run.text),
        text: run.text,
      },
    ];
  }

  /** The pictures of a page first, then what the team wrote. */
  private filesOf(test: string, id: string, round: number): Work[] {
    const folder = path.join(
      getBenchmarksDir(this.deps.home),
      id,
      `${test}-${round}`
    );
    const pictures = entriesOf(folder)
      .filter(entry => entry.isFile() && entry.name.endsWith('.png'))
      .map(entry => workFile(folder, entry.name));
    const root = path.join(folder, RUN_WORK_FOLDER);
    const written: Work[] = [];
    const walk = (below: string) => {
      for (const entry of entriesOf(path.join(root, below))) {
        const at = path.posix.join(below, entry.name);
        if (written.length >= MAX_FILES) return;
        if (entry.isDirectory()) walk(at);
        else if (entry.isFile()) written.push(workFile(root, at));
      }
    };
    walk('');
    return [...pictures, ...written];
  }

  private at(): string {
    return path.join(getBenchmarksDir(this.deps.home), COMPARISONS_FILE);
  }

  private read(): Comparison[] {
    const file = this.at();
    if (!fs.existsSync(file)) return [];
    // One that can't be read is an error: a new one would lose the verdicts
    return ComparisonsFileSchema.parse(
      JSON.parse(fs.readFileSync(file, 'utf8'))
    ).comparisons;
  }

  private save(comparisons: Comparison[]): void {
    fs.mkdirSync(path.dirname(this.at()), { recursive: true, mode: 0o700 });
    writeFileAtomic(
      this.at(),
      `${JSON.stringify({ format: 1, comparisons }, null, 2)}\n`,
      0o600
    );
  }
}

function entriesOf(folder: string): fs.Dirent[] {
  try {
    return fs
      .readdirSync(folder, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function workFile(root: string, at: string): Work {
  const file = path.join(root, at);
  return {
    path: at,
    kind: /\.png$/i.test(at) ? 'picture' : 'text',
    bytes: fs.lstatSync(file).size,
    file,
  };
}

function readStart(file: string, most: number): Buffer {
  const { O_RDONLY, O_NOFOLLOW } = fs.constants;
  const from = fs.openSync(file, O_RDONLY | O_NOFOLLOW);
  try {
    const buffer = Buffer.alloc(Math.min(most, fs.fstatSync(from).size));
    return buffer.subarray(0, fs.readSync(from, buffer, 0, buffer.length, 0));
  } finally {
    fs.closeSync(from);
  }
}

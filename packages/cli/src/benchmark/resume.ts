/** Going on with a run that was stopped, from what it left in its folder. */
import * as fs from 'fs';
import * as path from 'path';
import {
  type BenchmarkResult,
  getBenchmarksDir,
  parseBenchmark,
} from '@svanschooten/ai-office-core/benchmarks';
import {
  isAtWork,
  listRuns,
  readRun,
} from '@svanschooten/ai-office-daemon/runtime/benchmark-runs';
import { RUN_OPTIONS, type RunOptions } from './options';
import type { OwnOffice } from './own';
import { setupsOf } from './positions';
import { Refused } from './swap';

export interface Resumed {
  id: string;
  startedAt: string;
  options: RunOptions;
  lines: string[];
  /** Undefined when it was stopped before its first project was done. */
  result?: BenchmarkResult;
}

/** What may differ from how it was started. */
const ALLOWED = ['resume', 'maxCost', 'keep', 'dryRun'];

export async function resumedRun(
  id: string,
  asked: RunOptions,
  home: string
): Promise<Resumed> {
  const extra = RUN_OPTIONS.filter(option => {
    const name = option.attributeName();
    return (
      !ALLOWED.includes(name) && asked[name as keyof RunOptions] !== undefined
    );
  });
  if (extra.length > 0) {
    throw new Refused(
      `A run goes on as it was started, so without ${extra.map(({ long }) => long).join(', ')}: start a new one for that`
    );
  }
  const record = readRun(home, id);
  if (record === undefined) {
    const others = listRuns(home).filter(run => run.done < run.projects);
    throw new Refused(
      `There is no run "${id}" to go on with. ${others.length === 0 ? 'None was stopped' : `These have tests left: ${others.map(run => run.id).join(', ')}`}. Runs from before 0.6.0 can't go on`
    );
  }
  if (await isAtWork(home, id)) throw new Refused(`${id} is at work already`);
  const file = path.join(getBenchmarksDir(home), `${id}.json`);
  return {
    id,
    startedAt: record.startedAt,
    lines: record.lines,
    options: {
      ...(record.options as RunOptions),
      ...(asked.maxCost === undefined ? {} : { maxCost: asked.maxCost }),
      ...(asked.keep === undefined ? {} : { keep: asked.keep }),
    },
    ...(fs.existsSync(file)
      ? { result: parseBenchmark(JSON.parse(fs.readFileSync(file, 'utf8'))) }
      : {}),
  };
}

/** The positions that took part, and that would now work differently. */
export function changedSince(
  { team = [] }: BenchmarkResult,
  own: OwnOffice | undefined,
  /** Its model is the swap's, not the office's. */
  swapped: string | undefined
): string[] {
  const now = setupsOf(
    team.map(({ position }) => position),
    own?.home
  );
  return team
    .filter(then => {
      const its = now.find(({ position }) => position === then.position);
      return (
        its?.hash !== then.hash ||
        (own !== undefined &&
          then.position !== swapped &&
          its.model !== then.model)
      );
    })
    .map(({ position }) => position);
}

/** The pictures of the projects it did before, by test and round. */
export function picturesOf(folder: string): Record<string, string[]> {
  return Object.fromEntries(
    fs
      .readdirSync(folder, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(({ name }) => [
        name,
        fs
          .readdirSync(path.join(folder, name))
          .filter(file => file.endsWith('.png'))
          .sort(),
      ])
      .filter(([, files]) => files!.length > 0)
  );
}

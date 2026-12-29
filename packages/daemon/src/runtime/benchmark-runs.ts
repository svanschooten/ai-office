/**
 * The runs of the benchmark, by what each keeps in its own folder in
 * `benchmarks/`: what was asked and how far it is, to go on with it later and
 * to follow it from elsewhere. Whether it is at work tells a lock, which the
 * system drops when its process ends, however it ends.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import {
  BENCHMARK_TESTS,
  getBenchmarksDir,
} from '@svanschooten/ai-office-core/benchmarks';
import { writeFileAtomic } from '@svanschooten/ai-office-core/config/yaml-edit';
import { type HomeLock, lockHome } from '../home-lock';

/** What is kept of what it said. */
const LINES = 200;

const RunRecordSchema = z.object({
  id: z.string(),
  startedAt: z.iso.datetime(),
  /** The options it was started with, as `benchmark run` has them. */
  options: z.looseObject({}),
  /** Its process, while it is at work. */
  pid: z.number().int().positive().optional(),
  /** Of every round. */
  projects: z.number().int().min(1),
  done: z.number().int().min(0),
  /** In US dollars, so far and at most; unset without a price. */
  cost: z.number().min(0).optional(),
  maxCost: z.number().min(0).optional(),
  /** What it is at. */
  now: z
    .object({
      test: z.enum(BENCHMARK_TESTS),
      round: z.number().int().min(1),
      since: z.iso.datetime(),
    })
    .optional(),
  /** Why it ended with projects left; unset when it was stopped or killed. */
  problem: z.string().optional(),
  lines: z.array(z.string()),
});
export type RunRecord = z.infer<typeof RunRecordSchema>;

const folderOf = (home: string, id: string) =>
  path.join(getBenchmarksDir(home), id);
const fileOf = (home: string, id: string) =>
  path.join(folderOf(home, id), 'run.json');
const lockOf = (home: string, id: string) =>
  path.join(folderOf(home, id), 'run.lock');

/** Undefined when there is none, as for a run from before 0.6.0. */
export function readRun(home: string, id: string): RunRecord | undefined {
  try {
    const record = RunRecordSchema.parse(
      JSON.parse(fs.readFileSync(fileOf(home, id), 'utf8'))
    );
    return record.id === id ? record : undefined;
  } catch {
    return undefined;
  }
}

/** The newest first. */
export function listRuns(home: string): RunRecord[] {
  const dir = getBenchmarksDir(home);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .flatMap(({ name }) => readRun(home, name) ?? [])
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/** Another process is at work on it. */
export async function isAtWork(home: string, id: string): Promise<boolean> {
  if (!fs.existsSync(lockOf(home, id))) return false;
  const lock = await lockHome(lockOf(home, id));
  lock?.release();
  return lock === undefined;
}

/** A run at work: keeps its record up to date. */
export class RunLog {
  private constructor(
    private readonly file: string,
    private readonly lock: HomeLock,
    private readonly record: RunRecord
  ) {}

  /** Undefined when another process is at work on it. */
  static async open(
    home: string,
    record: RunRecord
  ): Promise<RunLog | undefined> {
    // Who looks whether it is at work has the lock for a moment too
    for (let tries = 0; tries < 10; tries++) {
      const lock = await lockHome(lockOf(home, record.id));
      if (lock !== undefined) {
        const log = new RunLog(fileOf(home, record.id), lock, {
          ...record,
          pid: process.pid,
        });
        log.update({});
        return log;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return undefined;
  }

  update(change: Partial<RunRecord>): void {
    Object.assign(this.record, change);
    // The options can hold an address with a password in it
    writeFileAtomic(this.file, `${JSON.stringify(this.record, null, 2)}\n`);
  }

  say(line: string): void {
    this.update({ lines: [...this.record.lines, line].slice(-LINES) });
  }

  close(): void {
    this.update({ now: undefined });
    this.lock.release();
  }
}

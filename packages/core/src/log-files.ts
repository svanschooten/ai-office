/**
 * The daemon's log files: one per day, JSON per line, old ones removed. And
 * reading them: the last lines, or what was written since a position an
 * earlier read returned.
 */
import * as fs from 'fs';
import * as path from 'path';

const LOG_NAME = /^office-(\d{4}-\d\d-\d\d)\.log$/;
/** Whether a file in a log folder is one the daemon wrote. */
export const isDaemonLog = (name: string) =>
  LOG_NAME.test(name) || name === 'startup.log';

const fileOf = (directory: string, day: string) =>
  path.join(directory, `office-${day}.log`);
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;

/**
 * Make the folder for the log and see that it can be written. One level at a
 * time: Node's recursive `mkdir` never returns where a folder can't be made
 * although its parent is there, as in `/proc`.
 */
export function makeLogFolder(directory: string): void {
  const missing: string[] = [];
  for (
    let at = path.resolve(directory);
    !fs.existsSync(at) && path.dirname(at) !== at;
    at = path.dirname(at)
  ) {
    missing.unshift(at);
  }
  for (const folder of missing) {
    try {
      fs.mkdirSync(folder, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  fs.accessSync(directory, fs.constants.W_OK | fs.constants.X_OK);
}

/** The days that have a log file, oldest first. */
function loggedDays(directory: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return [];
  }
  return names
    .flatMap(name => LOG_NAME.exec(name)?.[1] ?? [])
    .sort((a, b) => a.localeCompare(b));
}

/** Appends to the day's file and removes those past their retention. */
export class LogWriter {
  private day = '';
  private handle: number | undefined;

  constructor(
    readonly directory: string,
    /** Days a file is kept, today included; 0 or less keeps all. */
    private retentionDays: number,
    private readonly now: () => number = Date.now
  ) {}

  write(line: string): void {
    const day = dayOf(this.now());
    if (day !== this.day || this.handle === undefined) this.open(day);
    fs.writeSync(this.handle!, `${line}\n`);
  }

  /** Keep files for this many days from now on. */
  retain(days: number): void {
    if (days === this.retentionDays) return;
    this.retentionDays = days;
    this.prune();
  }

  close(): void {
    if (this.handle !== undefined) fs.closeSync(this.handle);
    this.handle = undefined;
  }

  private open(day: string): void {
    this.close();
    makeLogFolder(this.directory);
    // Logs name projects and files: for their owner only
    this.handle = fs.openSync(fileOf(this.directory, day), 'a', 0o600);
    this.day = day;
    this.prune();
  }

  private prune(): void {
    if (this.retentionDays <= 0) return;
    const oldest = dayOf(this.now() - (this.retentionDays - 1) * DAY_MS);
    for (const day of loggedDays(this.directory)) {
      if (day < oldest) fs.rmSync(fileOf(this.directory, day), { force: true });
    }
  }
}

/** The most one read looks at, per file. */
const MAX_BYTES = 1024 * 1024;

export interface LogLines {
  lines: string[];
  /** Pass it to the next read to get what came after. */
  cursor: string;
}

export interface LogQuery {
  /** At most this many: the last ones without `after`. */
  lines: number;
  /** A cursor of an earlier read. */
  after?: string | undefined;
}

/** `0`, before everything, or a day and a place in its file. */
export const LOG_CURSOR = /^(0|\d{4}-\d\d-\d\d:\d{1,15})$/;

/** The complete lines from `from` on, and where they end. */
function readLines(
  file: string,
  from: number | 'end'
): { lines: string[]; start: number; end: number } {
  const handle = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(handle);
    // A shorter file than last time is a new one: read it from the start
    const start =
      from === 'end' ? Math.max(0, size - MAX_BYTES) : from > size ? 0 : from;
    const buffer = Buffer.alloc(Math.min(size - start, MAX_BYTES));
    const read = fs.readSync(handle, buffer, 0, buffer.length, start);
    const chunk = buffer.subarray(0, read);
    // A line still being written waits for the next read; one longer than a
    // read would otherwise be waited for forever
    const complete = chunk.lastIndexOf(0x0a) + 1;
    const length =
      complete === 0 && chunk.length === MAX_BYTES ? MAX_BYTES : complete;
    const lines = chunk.subarray(0, length).toString('utf8').split('\n');
    if (lines.at(-1) === '') lines.pop();
    return { lines, start, end: start + length };
  } finally {
    fs.closeSync(handle);
  }
}

function tail(directory: string, count: number): LogLines {
  const days = loggedDays(directory);
  const found: string[] = [];
  let cursor = '0';
  for (let i = days.length - 1; i >= 0 && found.length < count; i--) {
    const day = days[i]!;
    const read = readLines(fileOf(directory, day), 'end');
    // The first line may have been cut where the read began
    if (read.start > 0) read.lines.shift();
    found.unshift(...read.lines.slice(-(count - found.length)));
    if (i === days.length - 1) cursor = `${day}:${read.end}`;
  }
  return { lines: found, cursor };
}

export function readLog(
  directory: string,
  { lines: count, after }: LogQuery
): LogLines {
  if (after === undefined) return tail(directory, count);
  const [from = '', offset = '0'] = after === '0' ? [] : after.split(':');
  const found: string[] = [];
  let cursor = after;
  for (const day of loggedDays(directory)) {
    if (day < from) continue;
    const read = readLines(
      fileOf(directory, day),
      day === from ? Number(offset) : 0
    );
    const room = count - found.length;
    if (read.lines.length > room) {
      const kept = read.lines.slice(0, room);
      const bytes = Buffer.byteLength(kept.map(l => `${l}\n`).join(''));
      found.push(...kept);
      cursor = `${day}:${read.start + bytes}`;
      break;
    }
    found.push(...read.lines);
    cursor = `${day}:${read.end}`;
    if (found.length >= count) break;
  }
  return { lines: found, cursor };
}

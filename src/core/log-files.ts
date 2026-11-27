/**
 * Reading the daemon's log: its last lines, or what was written since a
 * position an earlier read returned.
 */
import * as fs from 'fs';
import * as path from 'path';

/** The log file of a daemon that logs to `directory`. */
export function logFile(directory: string): string {
  return path.join(directory, 'log.txt');
}

/** The most one read looks at. */
const MAX_BYTES = 1024 * 1024;

export interface LogLines {
  lines: string[];
  /** Pass it to the next read to get what came after. */
  cursor: string;
}

export interface LogQuery {
  /** At most this many, from the end without `after`. */
  lines: number;
  /** A cursor of an earlier read. */
  after?: number | undefined;
}

function readRange(file: number, from: number, to: number): Buffer {
  const buffer = Buffer.alloc(to - from);
  const read = fs.readSync(file, buffer, 0, buffer.length, from);
  return buffer.subarray(0, read);
}

export function readLog(file: string, { lines, after }: LogQuery): LogLines {
  let handle: number;
  try {
    handle = fs.openSync(file, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { lines: [], cursor: '0' };
  }
  try {
    const { size } = fs.fstatSync(handle);
    // A shorter file than last time is a new one: read it from the start
    const from =
      after === undefined
        ? Math.max(0, size - MAX_BYTES)
        : after > size
          ? 0
          : after;
    const chunk = readRange(handle, from, Math.min(size, from + MAX_BYTES));
    // A line still being written waits for the next read
    const complete = chunk.lastIndexOf(0x0a) + 1;
    // A line longer than a read would otherwise be waited for forever
    const end =
      complete === 0 && chunk.length === MAX_BYTES ? MAX_BYTES : complete;
    const found = chunk.subarray(0, end).toString('utf8').split('\n');
    if (found.at(-1) === '') found.pop();
    if (after === undefined) {
      // The first of them may have been cut where the read began
      if (from > 0) found.shift();
      return { lines: found.slice(-lines), cursor: String(from + end) };
    }
    if (found.length <= lines) {
      return { lines: found, cursor: String(from + end) };
    }
    const kept = found.slice(0, lines);
    const bytes = Buffer.byteLength(`${kept.join('\n')}\n`);
    return { lines: kept, cursor: String(from + bytes) };
  } finally {
    fs.closeSync(handle);
  }
}

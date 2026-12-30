/**
 * One copy of the database before a new version changes it (ADR-037), made
 * whether backups are on or not: an older version can't open it after that.
 * To go back, install that version and put the copy in the database's place.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  DatabaseError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';

const COPY = '.before-upgrade-from-';
/** Names the version an upgrade began at, until the upgrade is done. */
const MARK = '.upgrading';

/** Room to spare for what the upgrade itself writes. */
const SPARE_BYTES = 50 * 1024 * 1024;

const megabytes = (bytes: number) => `${Math.ceil(bytes / 1e6)} MB`;

/**
 * Copy the database `file`, now at version `current`. `fold` puts what is in
 * the log beside it into the file. The file may be open, but not written to.
 */
export async function copyBeforeUpgrade(
  file: string,
  current: number,
  fold: () => Promise<void>
): Promise<void> {
  const began = beganAt(file);
  // An upgrade that failed halfway: the copy from before it is the good one
  if (
    began !== undefined &&
    began < current &&
    fs.existsSync(copyOf(file, began))
  ) {
    return;
  }
  const copy = copyOf(file, current);
  const partial = `${copy}.partial`;
  let needed = 0;
  try {
    await fold();
    needed = fs.statSync(file).size;
    fs.rmSync(partial, { force: true });
    const { bavail, bsize } = fs.statfsSync(path.dirname(file));
    if (bavail * bsize < needed + SPARE_BYTES) {
      throw new Error(`only ${megabytes(bavail * bsize)} is free`);
    }
    await fs.promises.copyFile(file, partial, fs.constants.COPYFILE_FICLONE);
    fs.chmodSync(partial, 0o600);
    if (!(await same(file, partial)))
      throw new Error('the copy is not the same');
    flush(partial);
    fs.renameSync(partial, copy);
    flushFolder(file);
    for (const old of copiesOf(file)) {
      if (old !== copy) fs.rmSync(old, { force: true });
    }
    fs.writeFileSync(file + MARK, String(current), {
      mode: 0o600,
      flush: true,
    });
    flushFolder(file);
  } catch (error) {
    try {
      fs.rmSync(partial, { force: true });
    } catch {
      // Why the copy failed says more
    }
    throw new DatabaseError(
      `This version of the office has to change its database, and first makes a copy of it. That failed: ${errorMessage(error)}. It needs ${megabytes(needed + SPARE_BYTES)} free in ${path.dirname(file)}. Nothing was changed, and the version you had still works.`
    );
  }
}

/** The upgrade is done: the next one makes a new copy. */
export function upgradeDone(file: string): void {
  fs.rmSync(file + MARK, { force: true });
}

const copyOf = (file: string, version: number) => `${file}${COPY}${version}`;

function copiesOf(file: string): string[] {
  const folder = path.dirname(file);
  const start = path.basename(file) + COPY;
  return fs
    .readdirSync(folder)
    .filter(
      name => name.startsWith(start) && /^\d+$/.test(name.slice(start.length))
    )
    .map(name => path.join(folder, name));
}

function beganAt(file: string): number | undefined {
  if (!fs.existsSync(file + MARK)) return undefined;
  const version = Number(fs.readFileSync(file + MARK, 'utf8'));
  return Number.isInteger(version) ? version : undefined;
}

/**
 * On the disk itself, and not only in memory: after a power cut the upgrade
 * could be there and the copy empty.
 */
function flush(file: string): void {
  // Windows flushes only what is open to write
  const open = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(open);
  } finally {
    fs.closeSync(open);
  }
}

/** The names of the files beside `file`, where the system can do that. */
function flushFolder(file: string): void {
  if (process.platform === 'win32') return;
  const open = fs.openSync(path.dirname(file), 'r');
  try {
    fs.fsyncSync(open);
  } finally {
    fs.closeSync(open);
  }
}

async function same(one: string, other: string): Promise<boolean> {
  const [a, b] = [await fs.promises.open(one), await fs.promises.open(other)];
  try {
    if ((await a.stat()).size !== (await b.stat()).size) return false;
    const [left, right] = [Buffer.alloc(1 << 20), Buffer.alloc(1 << 20)];
    for (let at = 0; ;) {
      const { bytesRead } = await a.read(left, 0, left.length, at);
      const read = await b.read(right, 0, right.length, at);
      if (bytesRead !== read.bytesRead) return false;
      if (bytesRead === 0) return true;
      if (left.compare(right, 0, bytesRead, 0, bytesRead) !== 0) return false;
      at += bytesRead;
    }
  } finally {
    await a.close();
    await b.close();
  }
}

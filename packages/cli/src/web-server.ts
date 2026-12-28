/**
 * The web UI's server beside this machine's daemon: a process of its own,
 * which the CLI starts, finds again by the record it keeps, and stops.
 */
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { getLogsDir } from '@svanschooten/ai-office-core/paths';
import { fetchFrom } from './api/transport';
import { webEntry } from './web-entry';

/** What the server writes down while it listens. */
export interface WebRecord {
  url: string;
  pid: number;
  /** It answers with this, which tells it from another program. */
  id: string;
  /** SHA-256 fingerprint of its certificate, if it has one. */
  fingerprint?: string | undefined;
}

export interface WebState {
  url: string;
  running: boolean;
}

const POLL_MS = 100;
const STOP_WAIT_MS = 10_000;

export const webRecordFile = (home: string) => path.join(home, 'web.json');

export function readWebRecord(home: string): WebRecord | undefined {
  try {
    const found = JSON.parse(
      fs.readFileSync(webRecordFile(home), 'utf8')
    ) as Partial<WebRecord>;
    return typeof found.url === 'string' &&
      typeof found.id === 'string' &&
      Number.isInteger(found.pid) &&
      found.pid! > 0
      ? (found as WebRecord)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the server on record answers, and is that one. */
async function answers(record: WebRecord | undefined): Promise<boolean> {
  if (record === undefined) return false;
  const { url, id, fingerprint } = record;
  try {
    const response = await fetchFrom(`${url}/web-health`, fingerprint, 2000);
    return ((await response.json()) as { id?: unknown }).id === id;
  } catch {
    return false;
  }
}

/** The web UI of this machine's office; undefined when none was started. */
export async function webState(home: string): Promise<WebState | undefined> {
  const record = readWebRecord(home);
  if (record === undefined) return undefined;
  return { url: record.url, running: await answers(record) };
}

const pause = () => new Promise(resolve => setTimeout(resolve, POLL_MS));

/** Start it, unless it runs already. Its settings are AI_OFFICE_WEB_*. */
export async function startWeb(
  home: string,
  env: NodeJS.ProcessEnv,
  waitMs: number
): Promise<WebState & { already: boolean }> {
  const current = await webState(home);
  if (current?.running === true) return { ...current, already: true };

  const entry = webEntry();
  const logs = getLogsDir(home);
  fs.mkdirSync(logs, { recursive: true });
  const file = path.join(logs, 'web.log');
  const log = fs.openSync(file, 'a', 0o600);
  const offset = fs.fstatSync(log).size;
  const child = spawn(
    process.execPath,
    [entry, '--record', webRecordFile(home)],
    { detached: true, windowsHide: true, stdio: ['ignore', log, log], env }
  );
  fs.closeSync(log);
  let ended = false;
  child.once('exit', () => (ended = true));
  child.once('error', () => (ended = true));

  const deadline = Date.now() + waitMs;
  while (!ended && Date.now() < deadline) {
    const record = readWebRecord(home);
    if (
      record !== undefined &&
      record.pid === child.pid &&
      (await answers(record))
    ) {
      child.unref();
      return { url: record.url, running: true, already: false };
    }
    await pause();
  }
  child.unref();
  const said = fs.readFileSync(file).subarray(offset).toString().trim();
  throw new Error(
    ended
      ? `The web UI did not start:\n${said}`
      : `The web UI did not answer within ${waitMs / 1000}s (it still runs). Logs: ${file}`
  );
}

/**
 * Stop it; returns whether it ran. Its process is only ended once it has
 * proved to be the server on record: after a crash, the number may belong to
 * another program.
 */
export async function stopWeb(home: string): Promise<boolean> {
  const record = readWebRecord(home);
  if (record === undefined || !(await answers(record))) return false;
  process.kill(record.pid, 'SIGTERM');
  const deadline = Date.now() + STOP_WAIT_MS;
  while (await answers(record)) {
    if (Date.now() >= deadline) {
      throw new Error(`The web UI (process ${record.pid}) did not stop`);
    }
    await pause();
  }
  return true;
}

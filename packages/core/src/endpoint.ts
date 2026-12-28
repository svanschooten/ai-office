/**
 * Where the daemon of this home folder listens, written by it while it runs,
 * so that the CLI on the same machine finds it however it is configured.
 */
import * as fs from 'fs';
import * as path from 'path';

export interface Endpoint {
  url: string;
  /** SHA-256 fingerprint of its TLS certificate, to pin. */
  fingerprint?: string | undefined;
  pid: number;
  /** Names it is reached by, which the web UI beside it answers to as well. */
  allowedHosts?: readonly string[] | undefined;
  /** Why it runs with other settings than the saved ones, if it does. */
  warning?: string | undefined;
  /** It started with new `server` settings that are on trial. */
  trial?: boolean | undefined;
}

function endpointFile(home: string): string {
  return path.join(home, 'endpoint.json');
}

export function writeEndpoint(home: string, endpoint: Endpoint): void {
  fs.writeFileSync(endpointFile(home), `${JSON.stringify(endpoint)}\n`, {
    mode: 0o600,
  });
}

/** The endpoint on record; undefined when there is none to use. */
export function readEndpoint(home: string): Endpoint | undefined {
  try {
    const found = JSON.parse(
      fs.readFileSync(endpointFile(home), 'utf8')
    ) as Partial<Endpoint>;
    return typeof found.url === 'string' && typeof found.pid === 'number'
      ? (found as Endpoint)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Remove the record, if it is the one `pid` wrote. */
export function removeEndpoint(home: string, pid: number): void {
  if (readEndpoint(home)?.pid === pid) {
    fs.rmSync(endpointFile(home), { force: true });
  }
}

const logLocationFile = (home: string) => path.join(home, 'logs.json');

/**
 * Where the daemon of this home folder last logged to: kept when it stops, so
 * that its log is found when it doesn't run.
 */
export function writeLogLocation(home: string, directory: string): void {
  fs.writeFileSync(
    logLocationFile(home),
    `${JSON.stringify({ directory })}\n`,
    {
      mode: 0o600,
    }
  );
}

export function readLogLocation(home: string): string | undefined {
  try {
    const { directory } = JSON.parse(
      fs.readFileSync(logLocationFile(home), 'utf8')
    ) as { directory?: unknown };
    return typeof directory === 'string' ? directory : undefined;
  } catch {
    return undefined;
  }
}

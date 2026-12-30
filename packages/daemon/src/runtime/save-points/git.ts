/** What the parts of a project's save points share: running git, and paths. */
import * as fs from 'node:fs';
import {
  DEFAULT_FORBIDDEN_PATHS,
  matchesForbidden,
} from '@svanschooten/ai-office-core/fs-guard';

export interface RunOptions {
  timeout?: number | undefined;
  input?: string | undefined;
  maxOutput?: number | undefined;
  /** Next to 0, these are no failure. */
  exitCodes?: readonly number[] | undefined;
  /** An index other than the repository's. */
  index?: string | undefined;
  /** A folder other than the project's. */
  workTree?: string | undefined;
  /** Ends it. */
  signal?: AbortSignal | undefined;
  /** What it writes is for nobody else to read. */
  private?: boolean | undefined;
}

/** Runs git on the office's repository of a project. */
export type Git = (args: string[], options?: RunOptions) => Promise<Buffer>;

/** Only for you or the office to write, so going back leaves it alone. */
export function isOffices(name: string): boolean {
  // The office writes such a file beside the real one, and then renames it
  const file = name.replace(/(\.ai-office\/.+)\.[\w-]+\.tmp$/i, '$1');
  return (
    /(^|\/)\.ai-office\/notes(\/|$)/i.test(file) ||
    DEFAULT_FORBIDDEN_PATHS.some(
      pattern =>
        pattern.includes('.ai-office') && matchesForbidden(file, pattern)
    )
  );
}

export const isSecret = (file: string) =>
  ['.env', '.env.*'].some(pattern => matchesForbidden(file, pattern));

/** Paths as git reads them from its input. */
export const listOf = (files: readonly string[]) =>
  files.map(file => `${file}\0`).join('');

export const names = (output: Buffer): string[] =>
  output.toString('utf8').split('\0').slice(0, -1);

export const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** What is at a path, not following a link; undefined for nothing. */
export function at(file: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(codeOf(error) ?? '')) return undefined;
    throw error;
  }
}

/**
 * Pinning a worker to the playbooks its position lists (ADR-023): like its
 * template, a worker keeps the versions it was hired with until it is
 * reloaded, and the office keeps each version's content.
 */
import { Logger } from '@svanschooten/ai-office-core/logger';
import { ValidationError } from '@svanschooten/ai-office-core/errors';
import {
  RETIRED_PLAYBOOKS,
  type Playbook,
} from '@svanschooten/ai-office-core/config/playbooks';

/** The playbooks the office has now; `projectRoot` adds a project's. */
export interface PlaybookCatalog {
  find(
    id: string,
    projectRoot?: string
  ): { config: Playbook; version: string } | undefined;
  /** Stop watching a project's own playbooks. */
  release?(projectRoot: string): void;
}

/** Where the content of each pinned version is kept. */
export interface PlaybookVersionStore {
  save(version: string, playbook: Playbook): Promise<void>;
}

/**
 * The current version of each playbook, saved to the store, by id. A
 * playbook the office doesn't have is refused, or with `lenient` left out
 * and logged: a worker that comes back after one was removed keeps working.
 * One the office no longer ships is always left out, and logged.
 */
export async function pinPlaybooks(
  ids: readonly string[],
  sources: {
    catalog: PlaybookCatalog | undefined;
    store: PlaybookVersionStore;
    projectRoot?: string | undefined;
  },
  options: { lenient?: boolean } = {}
): Promise<Record<string, string>> {
  const pins: Record<string, string> = {};
  const missing: string[] = [];
  const retired: string[] = [];
  for (const id of ids) {
    const found = sources.catalog?.find(id, sources.projectRoot);
    if (found === undefined) {
      (RETIRED_PLAYBOOKS.has(id) ? retired : missing).push(id);
      continue;
    }
    await sources.store.save(found.version, found.config);
    pins[id] = found.version;
  }
  if (retired.length > 0) {
    Logger.warn(
      `Playbook ${retired.join(', ')} no longer ships with the office; left out`,
      { projectRoot: sources.projectRoot }
    );
  }
  if (missing.length > 0) {
    const what = `No playbook ${missing.join(', ')}`;
    if (options.lenient !== true) throw new ValidationError('playbooks', what);
    Logger.warn(`${what}; left out`, { projectRoot: sources.projectRoot });
  }
  return pins;
}

/** Whether two sets of pins name the same versions. */
export function samePins(
  a: Readonly<Record<string, string>> | undefined,
  b: Readonly<Record<string, string>> | undefined
): boolean {
  const left = Object.entries(a ?? {}).sort(([x], [y]) => x.localeCompare(y));
  const right = Object.entries(b ?? {}).sort(([x], [y]) => x.localeCompare(y));
  return JSON.stringify(left) === JSON.stringify(right);
}

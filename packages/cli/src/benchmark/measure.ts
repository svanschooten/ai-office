/**
 * What the evals and the benchmark both need of an office that ran a project:
 * its measurements, how far it got, and the code it ran.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import type { OfficeEvent } from '@svanschooten/ai-office-core/events';
import { REPOSITORY_ROOT } from './files';
import { matching, type TemporaryOffice } from './office';
import { type Answer, metrics, type Notice, type RunMetrics } from './metrics';

/** The metrics of the office's one project, as far as it got. */
export async function measure(
  office: TemporaryOffice
): Promise<{ events: OfficeEvent[]; metrics: RunMetrics }> {
  const events = await office.events().catch((): OfficeEvent[] => []);
  const inbox = await office
    .cli<Notice[]>('inbox', 'list')
    .catch((): Notice[] => []);
  // Unread answers measure nothing, not zero
  const stored = await answers(office, events).catch((error: unknown) => {
    console.warn('Could not read the answers', error);
    return null;
  });
  return { events, metrics: metrics(events, inbox, stored) };
}

/** Every answer the project's workers stored, terminated workers' too. */
async function answers(
  office: TemporaryOffice,
  events: OfficeEvent[]
): Promise<Answer[]> {
  const api = office.api();
  const all: Answer[] = [];
  for (const hired of matching(events, 'worker.hired')) {
    const workerId = hired.workerId;
    if (workerId === undefined) continue;
    let cursor: string | undefined;
    do {
      const page = await api.getWorkersByIdHistory(workerId, {
        cursor,
        limit: 200,
      });
      for (const entry of page.items) {
        if (entry.role === 'assistant') {
          all.push({
            workerId,
            content: entry.content,
            createdAt: entry.createdAt,
          });
        }
      }
      cursor = page.nextCursor;
    } while (cursor !== undefined);
  }
  return all;
}

/**
 * The commit the run was made from, to compare runs by, with `-dirty` when
 * tracked files were changed since. Undefined for an installed package, also
 * when that is inside a repository of someone's own.
 */
export function commit(): string | undefined {
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: REPOSITORY_ROOT,
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  try {
    const top = fs.realpathSync(git('rev-parse', '--show-toplevel'));
    if (top !== fs.realpathSync(REPOSITORY_ROOT)) return undefined;
    const head = git('rev-parse', '--short', 'HEAD');
    const changed = git('status', '--porcelain', '--untracked-files=no');
    return changed === '' ? head : `${head}-dirty`;
  } catch {
    return undefined;
  }
}

/** The status the office's one project got to last. */
export function lastStatus(events: OfficeEvent[]): string | null {
  const changes = matching(events, 'project.status_changed');
  const last = changes.at(-1)?.data as { to: string } | undefined;
  if (last !== undefined) return last.to;
  return matching(events, 'project.created').length > 0 ? 'created' : null;
}

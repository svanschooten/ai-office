/** Moving a hired worker to the latest version of its template. */
import type { PositionCatalog } from '@svanschooten/ai-office-core/config/positions';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import type { Office } from '../office';
import {
  pinPlaybooks,
  samePins,
  type PlaybookCatalog,
} from '../worker/playbook-pins';

export interface ReloadDeps {
  office: Office;
  positions: PositionCatalog;
  playbooks: PlaybookCatalog | undefined;
  events: EventSink;
}

export interface Reloaded {
  id: string;
  from: string | undefined;
  to: string;
  /** Whether its template or its playbooks changed. */
  moved: boolean;
}

/**
 * Move a worker, by id or name, to the latest version of its template from
 * its next turn on.
 */
export async function reloadWorker(
  target: string,
  deps: ReloadDeps
): Promise<Reloaded> {
  const workers = deps.office.getActiveWorkers();
  const worker =
    workers.get(target) ??
    Array.from(workers.values()).find(
      w => w.getConfig().name.toLowerCase() === target.toLowerCase()
    );
  if (worker === undefined) throw new NotFoundError('Worker', target);
  const config = worker.getConfig();
  const template = deps.positions.find(config.position, config.root_directory);
  if (template === undefined) {
    throw new NotFoundError('Position', config.position);
  }
  const from = config.template_version;
  // Its playbooks move to their latest versions too
  const playbooks = await pinPlaybooks(template.config.playbooks ?? [], {
    catalog: deps.playbooks,
    store: deps.office.getDatabase().playbookVersions,
    projectRoot: config.root_directory,
  });
  const playbooksMoved = !samePins(playbooks, config.playbook_versions);
  const moved = from !== template.version || playbooksMoved;
  if (moved) {
    await worker.reload(template.config, template.version, playbooks);
    await deps.events.emit({
      type: 'worker.reloaded',
      actor: 'user',
      workerId: config.id,
      projectId: config.current_project,
      data: {
        from,
        to: template.version,
        ...(playbooksMoved ? { playbooks } : {}),
      },
    });
  }
  return { id: config.id, from, to: template.version, moved };
}

import { z } from 'zod';
import type { OfficeEvent } from '@svanschooten/ai-office-core/events';
import type { Project } from '@svanschooten/ai-office-core/types';
import type {
  UsageRepository,
  UsageTotals,
} from '../../store/repositories/usage';
import { route } from '../route';
import { ProjectResultsResource } from '../schemas/resources';
import type { ApiDeps } from './deps';

const Query = z.strictObject({
  all: z.enum(['true', 'false']).optional(),
});

const RESULT_EVENTS = [
  'project.created',
  'project.status_changed',
  'project.completed',
  'routine.run',
] as const;

type StatusChange = OfficeEvent<'project.status_changed'>;

export function projectResultsRoute(deps: ApiDeps) {
  return route({
    method: 'get',
    path: '/projects/results',
    summary: 'List completed project results, newest first',
    tag: 'projects',
    access: 'read',
    forProjects: 'filtered',
    query: Query,
    response: ProjectResultsResource,
    handler: async ({ query, principal }) => {
      const all = query.all === 'true';
      const projects = deps.ceo.projects
        .listProjects()
        .filter(
          project =>
            (principal.projects === undefined ||
              principal.projects.includes(project.id)) &&
            (project.status === 'completed' || project.status === 'archived') &&
            (all || project.kind !== 'job')
        );
      const database = deps.office.getDatabase();
      const items: z.output<typeof ProjectResultsResource>['items'] = [];
      for (const project of projects) {
        const { id, name } = project;
        const history = await database.events.list({
          projectId: id,
          types: RESULT_EVENTS,
        });
        if (
          !all &&
          (history.some(event => event.type === 'routine.run') ||
            (await database.routines.hasRun(id)))
        )
          continue;
        const timing = await timingOf(project, history, database.usage);
        if (timing === undefined) continue;

        const usage = await database.usage.projectModels(id);
        const totals: UsageTotals = {
          calls: 0,
          requests: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          cost: 0,
        };
        const models = usage.map(
          ({ backend, model, unpricedCalls, ...modelTotals }) => {
            for (const key of Object.keys(totals) as (keyof UsageTotals)[]) {
              totals[key] += modelTotals[key];
            }
            return { backend, model, unpricedCalls };
          }
        );
        items.push({ id, name: name ?? id, ...timing, totals, models });
      }
      items.sort((a, b) => {
        const aTime =
          a.completedAt === null ? -Infinity : Date.parse(a.completedAt);
        const bTime =
          b.completedAt === null ? -Infinity : Date.parse(b.completedAt);
        return bTime - aTime || a.id.localeCompare(b.id);
      });
      return { items };
    },
  });
}

/** Undefined when it was not completed before it was archived. */
async function timingOf(
  { id, status, createdAt }: Project,
  history: OfficeEvent[],
  usage: UsageRepository
) {
  const changes = history.filter(
    (event): event is StatusChange => event.type === 'project.status_changed'
  );
  const last = changes.at(-1);
  if (
    status === 'archived' &&
    (last === undefined ? history.length === 0 : last.data.from !== 'completed')
  ) {
    return undefined;
  }
  const completedAt =
    (
      changes.filter(event => event.data.to === 'completed').at(-1) ??
      // All that older projects have
      history.filter(event => event.type === 'project.completed').at(-1)
    )?.ts ?? null;
  return {
    completedAt,
    elapsedMs:
      completedAt === null
        ? null
        : Math.max(0, Date.parse(completedAt) - Date.parse(createdAt)),
    activeMs: await usage.workedMs(id),
  };
}

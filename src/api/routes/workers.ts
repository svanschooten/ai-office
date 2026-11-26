import { z } from 'zod';
import { NotFoundError } from '../../core/errors';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import {
  QueuedMessageResource,
  Success,
  WorkerResource,
} from '../schemas/resources';
import { IdParams } from './common';
import type { ApiDeps } from './deps';

export function workerRoutes(deps: ApiDeps): Route[] {
  const { office, ceo } = deps;
  const tag = 'workers';

  /** An active worker by id, or else by name. */
  const find = (target: string) => {
    const workers = office.getActiveWorkers();
    const found =
      workers.get(target) ??
      Array.from(workers.values()).find(
        w => w.getConfig().name.toLowerCase() === target.toLowerCase()
      );
    if (found === undefined) throw new NotFoundError('Worker', target);
    return found;
  };

  const projectOfWorker = (target: string) => {
    try {
      return find(target).getConfig().current_project ?? undefined;
    } catch {
      // Unknown: a limited token learns nothing about it
      return undefined;
    }
  };

  const describe = async (worker: ReturnType<typeof find>) => {
    const config = worker.getConfig();
    const record = await office.getDatabase().workers.get(config.id);
    return {
      ...config,
      projectId: config.current_project,
      status: record?.status,
      waitReason: record?.waitReason ?? null,
    };
  };

  return [
    route({
      method: 'get',
      path: '/workers',
      summary: 'Active workers and what they are doing',
      tag,
      access: 'read',
      forProjects: 'filtered',
      query: PageQuery,
      response: pageOf(WorkerResource),
      handler: async ({ query, principal }) => {
        const { projects } = principal;
        const visible = Array.from(office.getActiveWorkers().values()).filter(
          w =>
            projects === undefined ||
            projects.includes(w.getConfig().current_project ?? '')
        );
        const page = paginate(visible, query, w => w.getConfig().id);
        return { ...page, items: await Promise.all(page.items.map(describe)) };
      },
    }),
    route({
      method: 'get',
      path: '/workers/:id',
      summary: 'A worker, by id or name',
      tag,
      access: 'read',
      forProjects: ({ params }) => projectOfWorker(params.id),
      params: IdParams,
      response: WorkerResource,
      handler: ({ params }) => describe(find(params.id)),
    }),
    route({
      method: 'get',
      path: '/workers/:id/queue',
      summary: "A worker's message queue",
      tag,
      access: 'read',
      forProjects: ({ params }) => projectOfWorker(params.id),
      params: IdParams,
      query: PageQuery,
      response: pageOf(QueuedMessageResource),
      handler: async ({ params, query }) => {
        const queue = await find(params.id).getMessageQueue();
        return paginate(queue, query, m => `${m.createdAt}\u0000${m.id}`);
      },
    }),
    route({
      method: 'post',
      path: '/workers/:id/reload',
      summary: 'Move a worker to the latest version of its template',
      tag,
      access: 'approve',
      forProjects: ({ params }) => projectOfWorker(params.id),
      params: IdParams,
      response: z.object({
        id: z.string(),
        from: z.string().optional(),
        to: z.string(),
      }),
      handler: ({ params }) => ceo.reloadWorker(params.id),
    }),
    ...(['pause', 'resume', 'terminate'] as const).map(command =>
      route({
        method: 'post',
        path: `/workers/:id/${command}`,
        summary: `${command.charAt(0).toUpperCase()}${command.slice(1)} a worker, by id or name`,
        tag,
        access: 'approve',
        forProjects: ({ params }) => projectOfWorker(params.id),
        params: IdParams,
        response: Success.extend({ id: z.string() }),
        handler: async ({ params }) => {
          const worker = find(params.id);
          await worker[command]();
          return { success: true, id: worker.getConfig().id };
        },
      })
    ),
  ];
}

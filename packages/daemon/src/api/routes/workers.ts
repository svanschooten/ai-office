import { z } from 'zod';
import type { Office } from '../../agents/office';
import type { WorkerInstance } from '../../agents/worker/instance';
import type { WorkerRecord } from '../../store/repositories/workers';
import type { ConversationEntry } from '../../store/repositories/conversations';
import { actionsOf } from '../../runtime/conversation-context';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import { roleOf } from '@svanschooten/ai-office-core/roles';
import { PageQuery, pageOf, paginate, seqCursor, toPage } from '../pagination';
import { Route, route } from '../route';
import {
  HistoryEntryResource,
  QueuedMessageResource,
  Success,
  TeamMemberResource,
  WorkerResource,
} from '../schemas/resources';
import {
  IdParams,
  modelChange,
  ModelChangeBody,
  requireProject,
} from './common';
import type { ApiDeps } from './deps';

/** A worker as the API shows it. */
export async function describeWorker(office: Office, worker: WorkerInstance) {
  const config = worker.getConfig();
  const record = await office.getDatabase().workers.get(config.id);
  return {
    ...config,
    role: roleOf({ id: config.position, role: config.role }),
    projectId: config.current_project ?? undefined,
    status: record?.status,
    waitReason: record?.waitReason ?? null,
  };
}

/**
 * Everyone who worked on a project, the present first. Whoever left and came
 * back got a new id, but keeps the name and position: that is one person, as
 * a name is never held by two at a time.
 */
export function wholeTeam(records: readonly WorkerRecord[]) {
  const people = new Map<string, WorkerRecord[]>();
  for (const record of records) {
    const { name, position } = record.config;
    const who = JSON.stringify([name, position]);
    people.set(who, [...(people.get(who) ?? []), record]);
  }
  const team = Array.from(people.values(), hires => {
    const now =
      hires.find(h => h.status !== 'terminated') ?? hires[hires.length - 1]!;
    const { config, status, waitReason } = now;
    return {
      ...config,
      role: roleOf({ id: config.position, role: config.role }),
      projectId: config.current_project ?? undefined,
      status,
      waitReason,
      earlierIds: hires.filter(h => h !== now).map(h => h.id),
    };
  });
  const gone = (status: string) => Number(status === 'terminated');
  return team.sort((a, b) => gone(a.status) - gone(b.status));
}

/** A history entry as the API shows it. */
function describeEntry(entry: ConversationEntry) {
  const { seq, threadId, role, content, metadata, createdAt } = entry;
  const actions = actionsOf(metadata);
  return {
    seq,
    threadId,
    role,
    content,
    ...(actions.length === 0 ? {} : { actions }),
    createdAt,
  };
}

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

  /**
   * Any worker ever hired, terminated ones too, by id or else by name; of
   * several with that name, the latest.
   */
  const findHired = async (target: string) => {
    const workers = office.getDatabase().workers;
    const found =
      (await workers.get(target)) ??
      (await workers.list())
        .filter(w => w.config.name.toLowerCase() === target.toLowerCase())
        .at(-1);
    if (found === undefined) throw new NotFoundError('Worker', target);
    return found;
  };

  const projectOfHired = async (target: string) => {
    try {
      const found = await findHired(target);
      return found.currentProject ?? found.config.current_project ?? undefined;
    } catch {
      return undefined;
    }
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
        return {
          ...page,
          items: await Promise.all(
            page.items.map(w => describeWorker(office, w))
          ),
        };
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/workers',
      summary:
        'Everyone who worked on a project, also who left; who came back is there once',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: PageQuery,
      response: pageOf(TeamMemberResource),
      handler: async ({ params, query }) => {
        requireProject(deps, params.id);
        const hired = (await office.getDatabase().workers.list()).filter(
          w => w.config.current_project === params.id
        );
        return paginate(wholeTeam(hired), query, w => w.id);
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
      handler: ({ params }) => describeWorker(office, find(params.id)),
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
      method: 'get',
      path: '/workers/:id/history',
      summary:
        "A worker's conversation history in every thread, oldest first; terminated workers too",
      tag,
      access: 'read',
      forProjects: ({ params }) => projectOfHired(params.id),
      params: IdParams,
      query: PageQuery.extend({
        /** Only the last this many, oldest first; one page, no cursor. */
        last: z.coerce.number().int().min(1).max(500).optional(),
      }),
      response: pageOf(HistoryEntryResource).extend({
        worker: z.object({
          id: z.string(),
          name: z.string(),
          position: z.string(),
          status: z.string(),
        }),
      }),
      handler: async ({ params, query }) => {
        const found = await findHired(params.id);
        const { id, name, position } = found.config;
        const rows = await office
          .getDatabase()
          .conversations.history(
            found.id,
            seqCursor(query.cursor),
            query.last ?? query.limit + 1,
            { latest: query.last !== undefined }
          );
        const worker = { id, name, position, status: found.status };
        if (query.last !== undefined) {
          return { worker, items: rows.map(describeEntry) };
        }
        return {
          worker,
          ...toPage(rows, query.limit, e => String(e.seq), describeEntry),
        };
      },
    }),
    route({
      method: 'patch',
      path: '/workers/:id',
      summary:
        'Move a worker to another backend or model, from its next turn on',
      tag,
      access: 'admin',
      forProjects: ({ params }) => projectOfWorker(params.id),
      params: IdParams,
      body: ModelChangeBody,
      response: WorkerResource,
      handler: async ({ params, body }) => {
        const worker = find(params.id);
        const { backend, model } = modelChange(deps, worker.getConfig(), body);
        await worker.moveTo(backend, model);
        return describeWorker(office, worker);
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
        /** Whether its template or its playbooks changed. */
        moved: z.boolean(),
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

import { z } from 'zod';
import { EVENT_TYPES } from '../../core/events';
import { Logger } from '../../core/logger';
import { PageQuery, pageOf, paginate, seqCursor, toPage } from '../pagination';
import { Route, route } from '../route';
import {
  EventResource,
  ExecutionStatusResource,
  OfficeStatusResource,
  QueuedMessageResource,
  UsageResource,
} from '../schemas/resources';
import { ApiDeps, available } from './deps';

export const HealthResource = z.object({ status: z.literal('ok') });

/** `a,b` as a list of event types; `message.*` means every `message.` type. */
const EventTypes = z.string().transform((value, context) => {
  const types = value.split(',').flatMap(pattern => {
    const found = EVENT_TYPES.filter(type =>
      pattern.endsWith('*')
        ? type.startsWith(pattern.slice(0, -1))
        : type === pattern
    );
    if (found.length === 0) {
      context.addIssue({
        code: 'custom',
        message: `No event type matches "${pattern}"`,
      });
    }
    return found;
  });
  return Array.from(new Set(types));
});

const EventQuery = PageQuery.extend({
  project: z.string().optional(),
  worker: z.string().optional(),
  types: EventTypes.optional(),
});

export function officeRoutes(deps: ApiDeps, describe: () => unknown): Route[] {
  const { ceo, daemon } = deps;
  const tag = 'office';

  return [
    route({
      method: 'get',
      path: '/health',
      summary: 'Whether the daemon answers; shows no data',
      tag,
      access: 'public',
      response: HealthResource,
      handler: () => ({ status: 'ok' }),
    }),
    route({
      method: 'get',
      path: '/openapi.json',
      summary: 'This description of the API',
      tag,
      access: 'authenticated',
      forProjects: 'unrestricted',
      response: z.record(z.string(), z.unknown()),
      handler: () => describe(),
    }),
    route({
      method: 'get',
      path: '/office/status',
      summary: 'What the office is doing',
      tag,
      access: 'read',
      response: OfficeStatusResource,
      handler: () => ceo.getStatus(),
    }),
    route({
      method: 'get',
      path: '/office/execution',
      summary: 'Which sandbox runs code, or why execution is disabled',
      tag,
      access: 'read',
      forProjects: 'unrestricted',
      response: ExecutionStatusResource,
      handler: () => ceo.getExecutionStatus(),
    }),
    route({
      method: 'get',
      path: '/office/ceo/queue',
      summary: "The CEO's message queue",
      tag,
      access: 'read',
      query: PageQuery,
      response: pageOf(QueuedMessageResource),
      handler: async ({ query }) =>
        paginate(
          await ceo.getMessageQueue(),
          query,
          m => `${m.createdAt}\u0000${m.id}`
        ),
    }),
    route({
      method: 'post',
      path: '/office/stop',
      summary: 'Stop the daemon',
      tag,
      access: 'admin',
      response: z.object({
        message: z.string(),
        /** The process to wait for. */
        pid: z.number(),
        /** About how long it may take. */
        shutdownSeconds: z.number(),
      }),
      handler: () => {
        Logger.info('API Server: Received stop request via HTTP');
        setTimeout(() => void daemon.stop(), 100);
        return {
          message: 'Stopping daemon...',
          pid: process.pid,
          shutdownSeconds: deps.shutdownSeconds?.() ?? 30,
        };
      },
    }),
    route({
      method: 'get',
      path: '/usage',
      summary: 'Token usage and estimated cost',
      tag: 'usage',
      access: 'read',
      forProjects: ({ query }) => query.project,
      query: z.strictObject({
        project: z.string().optional(),
        since: z
          .string()
          .refine(v => !Number.isNaN(Date.parse(v)), 'must be a date')
          .optional(),
      }),
      response: UsageResource,
      handler: ({ query }) =>
        available(deps.usage).report({
          projectId: query.project,
          since:
            query.since === undefined
              ? undefined
              : new Date(query.since).toISOString(),
        }),
    }),
    route({
      method: 'get',
      path: '/events',
      summary: 'The event log, oldest first',
      tag: 'events',
      access: 'read',
      forProjects: 'filtered',
      stream: true,
      query: EventQuery,
      response: pageOf(EventResource),
      handler: async ({ query, principal }) => {
        const rows = await available(deps.eventLog).list({
          projectIds: principal.projects,
          after: seqCursor(query.cursor),
          limit: query.limit + 1,
          types: query.types,
          projectId: query.project,
          workerId: query.worker,
        });
        return toPage(
          rows,
          query.limit,
          e => String(e.seq),
          e => ({ ...e, project_id: e.projectId, worker_id: e.workerId })
        );
      },
    }),
  ];
}

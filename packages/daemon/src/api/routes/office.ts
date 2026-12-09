import { z } from 'zod';
import { LOG_CURSOR, readLog } from '@ai-office/core/log-files';
import { Logger } from '@ai-office/core/logger';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import {
  DiagnosisResource,
  ExecutionStatusResource,
  LogsResource,
  OfficeStatusResource,
  QueuedMessageResource,
  UsageResource,
} from '../schemas/resources';
import { ApiDeps, available } from './deps';

export const HealthResource = z.object({ status: z.literal('ok') });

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
      handler: async () => {
        const status = ceo.getStatus();
        const queue = await ceo.getMessageQueue();
        return { ...status, ceo: { ...status.ceo, queueDepth: queue.length } };
      },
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
      method: 'get',
      path: '/office/logs',
      summary: "The daemon's log: its last lines, or those after a cursor",
      tag,
      access: 'admin',
      query: z.strictObject({
        lines: z.coerce.number().int().min(1).max(1000).default(100),
        after: z
          .string()
          .regex(LOG_CURSOR, 'must be a cursor of an earlier read')
          .optional(),
      }),
      response: LogsResource,
      handler: ({ query }) => readLog(available(deps.logsDir), query),
    }),
    route({
      method: 'get',
      path: '/office/doctor',
      summary: 'Check the configuration, backends, sandbox, files and database',
      tag,
      access: 'admin',
      response: DiagnosisResource,
      handler: async () => ({ checks: await available(deps.diagnose)() }),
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
  ];
}

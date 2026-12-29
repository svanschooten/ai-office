import { z } from 'zod';
import { LOG_CURSOR, readLog } from '@svanschooten/ai-office-core/log-files';
import {
  ConfigurationError,
  ConflictError,
} from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';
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
import type { ApiDeps } from './deps';

const HealthResource = z.object({ status: z.literal('ok') });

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
      handler: ({ query }) => readLog(deps.logsDir, query),
    }),
    route({
      method: 'get',
      path: '/office/doctor',
      summary: 'Check the configuration, backends, sandbox, files and database',
      tag,
      access: 'admin',
      response: DiagnosisResource,
      handler: async () => ({ checks: await deps.diagnose() }),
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
          shutdownSeconds: deps.shutdownSeconds(),
        };
      },
    }),
    route({
      method: 'post',
      path: '/office/restart',
      summary:
        'Restart the office with the settings as saved, once no turn runs (quiet) or now',
      tag,
      access: 'admin',
      body: z
        .strictObject({
          /**
           * `quiet` (the default) waits until no turn runs; `now` waits at
           * most the shutdown grace, as stopping does.
           */
          when: z.enum(['quiet', 'now']).optional(),
        })
        .optional(),
      status: 202,
      response: z.object({
        message: z.string(),
        when: z.enum(['quiet', 'now']),
      }),
      handler: ({ body }) => {
        const when = body?.when ?? 'quiet';
        if (daemon.restart === undefined) {
          throw new ConflictError(
            'This office was not started by the daemon and cannot restart itself; stop and start it instead.'
          );
        }
        try {
          daemon.restart(when);
        } catch (error) {
          if (error instanceof ConfigurationError) {
            throw new ConflictError(
              `The saved settings don't load, so the office keeps running as it is: ${error.message}`
            );
          }
          throw error;
        }
        return {
          message:
            when === 'quiet'
              ? 'Restarting once no turn runs'
              : 'Restarting now',
          when,
        };
      },
    }),
    route({
      method: 'delete',
      path: '/office/restart',
      summary:
        'Call off a restart that still waits for turns; the office gives out turns again',
      tag,
      access: 'admin',
      response: z.object({ message: z.string() }),
      handler: () => {
        if (daemon.cancelRestart === undefined) {
          throw new ConflictError('This office cannot restart itself');
        }
        daemon.cancelRestart();
        return { message: 'Restart called off' };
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
        worker: z.string().optional(),
        since: z
          .string()
          .refine(v => !Number.isNaN(Date.parse(v)), 'must be a date')
          .optional(),
      }),
      response: UsageResource,
      handler: ({ query }) =>
        deps.usage.report({
          projectId: query.project,
          workerId: query.worker,
          since:
            query.since === undefined
              ? undefined
              : new Date(query.since).toISOString(),
        }),
    }),
  ];
}

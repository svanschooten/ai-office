import { z } from 'zod';
import { WebSocketServer } from 'ws';
import type { Principal } from '@svanschooten/ai-office-core/auth';
import { EVENT_TYPES } from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { cookie, SESSION_COOKIE } from '../auth/authenticator';
import { ApiError } from '../errors';
import { PageQuery, pageOf, seqCursor, toPage } from '../pagination';
import { Route, route, RouteContext } from '../route';
import {
  EventResource,
  LogEntryResource,
  SnapshotResource,
  VerifyResource,
} from '../schemas/resources';
import { eventView, visibleTypes } from '../stream/view';
import { sseSink } from '../stream/sse';
import { socketSink } from '../stream/websocket';
import type { ApiDeps } from './deps';
import { describeWorker } from './workers';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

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

const Sequence = z.coerce.number().int().min(0);

const StreamQuery = z.strictObject({
  project: z.string().optional(),
  worker: z.string().optional(),
  types: EventTypes.optional(),
  /** Replay events after this sequence number, then continue live. */
  since: Sequence.optional(),
});

const EventQuery = PageQuery.extend({
  ...StreamQuery.shape,
  /** Instead of a page: the newest this many, oldest first. */
  last: z.coerce.number().int().min(1).max(200).optional(),
});

type Filter = z.output<typeof StreamQuery>;

/** What to read from the log for this caller. */
function filterFor(query: Filter, principal: Principal) {
  return {
    types: visibleTypes(principal, query.types),
    projectId: query.project,
    projectIds: principal.projects,
    workerId: query.worker,
  };
}

/** Where to resume: `Last-Event-ID`, which a reconnect sends, or `since`. */
function resumeAfter({
  query,
  request,
}: RouteContext<unknown, Filter, unknown>): number | undefined {
  const header = request.headers['last-event-id'];
  if (header === undefined || header === '') return query.since;
  const parsed = Sequence.safeParse(header);
  if (!parsed.success) {
    throw new ApiError(
      'validation_error',
      'Last-Event-ID must be the id of an event'
    );
  }
  return parsed.data;
}

/**
 * Refuse to resume after an event the log doesn't have: the client followed
 * another log (another office, or this one before a restore) and would
 * silently miss everything up to there.
 */
function checkResume(after: number | undefined, head: number): void {
  if (after === undefined || after <= head) return;
  throw new ApiError(
    'conflict',
    `There is no event ${after}: the log ends at ${head}. Start again from GET /office/snapshot.`,
    [{ path: 'since', message: `at most ${head}` }]
  );
}

/** The stream of a caller who may read, for as long as it still may. */
async function streamFor(
  deps: ApiDeps,
  context: RouteContext<unknown, Filter, unknown>
) {
  const streams = deps.streams;
  const { principal, query } = context;
  const filter = filterFor(query, principal);
  const requested = resumeAfter(context);
  const head = await streams.head();
  checkResume(requested, head);
  const after = requested ?? head;
  // A stream opened with a cookie ends with its session, too
  const session =
    principal.via === 'session'
      ? cookie(context.request.headers, SESSION_COOKIE)
      : undefined;
  return {
    streams,
    // Last, with nothing awaited until the stream holds it
    admission: streams.admit(principal.tokenId),
    request: {
      after,
      filter,
      tokenId: principal.tokenId,
      allowed: async () =>
        principal.via === 'socket' ||
        ((session === undefined ||
          deps.auth.sessions.find(session) !== undefined) &&
          (await deps.auth.tokens.live(principal.tokenId)) !== undefined),
    },
  };
}

/** A browser page may open a socket only from our own or a listed origin. */
function checkOrigin(
  headers: { origin?: string | undefined; host?: string | undefined },
  listed: readonly string[]
): void {
  const { origin, host } = headers;
  if (origin === undefined || listed.includes(origin)) return;
  if (URL.parse(origin)?.host === host) return;
  throw new ApiError('forbidden', `Pages of ${origin} may not connect`);
}

export function eventRoutes(deps: ApiDeps): Route[] {
  const tag = 'events';
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });

  return [
    route({
      method: 'get',
      path: '/events',
      summary:
        'The event log: a live stream (server-sent events), or a page of it for `Accept: application/json`',
      tag,
      access: 'read',
      forProjects: 'filtered',
      stream: true,
      query: EventQuery,
      response: pageOf(EventResource),
      sse: async (context, res) => {
        const { streams, request, admission } = await streamFor(deps, context);
        try {
          await streams.open(sseSink(res, request.after), request, admission);
        } catch (error) {
          admission.release();
          throw error;
        }
      },
      handler: async ({ query, principal }) => {
        const log = deps.eventLog;
        const { types, ...filter } = filterFor(query, principal);
        checkResume(query.since, await log.head());
        const rows =
          types?.length === 0
            ? []
            : await log.list({
                ...filter,
                types,
                after: Math.max(seqCursor(query.cursor), query.since ?? 0),
                limit: query.last ?? query.limit + 1,
                latest: query.last !== undefined,
              });
        if (query.last !== undefined) return { items: rows.map(eventView) };
        return toPage(rows, query.limit, e => String(e.seq), eventView);
      },
    }),
    route({
      method: 'get',
      path: '/events/log',
      summary: 'The audit log: every event with its place in the hash chain',
      tag,
      access: 'admin',
      query: PageQuery.extend({
        project: z.string().optional(),
        types: EventTypes.optional(),
        since: Sequence.optional(),
        order: z
          .enum(['oldest', 'newest'])
          .default('oldest')
          .describe(
            '`newest` pages back from the latest event; its cursor then means before'
          ),
      }),
      response: pageOf(LogEntryResource),
      handler: async ({ query }) => {
        const newest = query.order === 'newest';
        const cursor = seqCursor(query.cursor);
        const rows =
          query.types?.length === 0
            ? []
            : await deps.eventLog.list({
                types: query.types,
                projectId: query.project,
                after: newest
                  ? (query.since ?? 0)
                  : Math.max(cursor, query.since ?? 0),
                before: newest && cursor > 0 ? cursor : undefined,
                newestFirst: newest,
                limit: query.limit + 1,
              });
        return toPage(rows, query.limit, e => String(e.seq));
      },
    }),
    route({
      method: 'get',
      path: '/events/verify',
      summary: 'Check the hash chain of the audit log',
      tag,
      access: 'admin',
      response: VerifyResource,
      handler: () => deps.eventLog.verify(),
    }),
    route({
      method: 'get',
      path: '/ws',
      summary: 'The live event stream over a WebSocket; server to client only',
      tag,
      access: 'read',
      forProjects: 'filtered',
      stream: true,
      query: StreamQuery,
      // What each message holds
      response: EventResource,
      socket: async (context, upgrade) => {
        checkOrigin(context.request.headers, deps.corsOrigins);
        const { streams, request, admission } = await streamFor(deps, context);
        const { req, socket, head } = upgrade.accept();
        // A handshake that fails never calls back
        socket.once('close', () => admission.release());
        sockets.handleUpgrade(req, socket, head, client => {
          streams
            .open(socketSink(client), request, admission)
            .catch((error: unknown) => {
              // Nothing else would hear of it, and the process must go on
              Logger.error('API Server: a WebSocket stream failed to open', {
                error: errorMessage(error),
              });
              client.close(1011, 'The stream could not start');
            });
        });
      },
      handler: () => {
        throw new ApiError('upgrade_required', 'Connect with a WebSocket');
      },
    }),
    route({
      method: 'get',
      path: '/office/snapshot',
      summary:
        'The office as it is now, to draw before following the stream from `seq`',
      tag: 'office',
      access: 'read',
      forProjects: 'filtered',
      response: SnapshotResource,
      handler: async ({ principal }) => {
        // Read first: whatever changes from here on is in the stream too
        const seq = await deps.eventLog.head();
        const { projects: allowed } = principal;
        const visible = (id: string | undefined) =>
          allowed === undefined || allowed.includes(id ?? '');
        const workers = await Promise.all(
          Array.from(deps.office.getActiveWorkers().values())
            .filter(w => visible(w.getConfig().current_project ?? undefined))
            .map(w => describeWorker(deps.office, w))
        );
        const depths = await deps.messages.depths();
        const depth = (address: string) => depths.get(address) ?? 0;
        return {
          seq,
          projects: deps.ceo.projects.listProjects().filter(p => visible(p.id)),
          workers: workers.map(w => ({
            ...w,
            queueDepth: depth(`worker:${w.id}`) + depth(`worker:${w.name}`),
          })),
          // The CEO, its queue and yours belong to no one project
          ...(allowed === undefined
            ? {
                ceo: { ...deps.ceo.getStatus().ceo, queueDepth: depth('ceo') },
                queues: { ceo: depth('ceo'), user: depth('user') },
              }
            : {}),
        };
      },
    }),
  ];
}

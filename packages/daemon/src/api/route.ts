/**
 * Routes are declared with the schemas of everything they take and return.
 * Mounting them validates requests and shapes responses; handlers only ever
 * see the validated values, and the OpenAPI spec is made from the same
 * declarations.
 */
import { createHash } from 'crypto';
import express, { Request, Response, Router, NextFunction } from 'express';
import { z } from 'zod';
import type { Principal, Scope } from '@svanschooten/ai-office-core/auth';
import {
  ApiMutation,
  canonicalJson,
} from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Authenticator, Credentials } from './auth/authenticator';
import { ApiError, toApiError } from './errors';
import type { Throttle } from './security';
import { Upgrade, upgradeOf } from './stream/upgrade';

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

export type Access = Scope | 'public' | 'authenticated';

/** What is recorded of a request that may change something. */
export type Audit = (change: ApiMutation, projectId?: string) => void;

/** A resource with a version: its `ETag`, checked against `If-Match`. */
export interface Versioned<P> {
  /** The schema it is shown with. */
  schema: z.ZodType;
  /** Names the resource, so that changes to it run one at a time. */
  key: (params: P) => string;
  /** The resource as it is now; undefined when there is none. */
  load: (params: P, query: unknown) => unknown;
}

export interface RouteContext<P, Q, B> {
  params: P;
  query: Q;
  body: B;
  /** The file, on a route with `raw`; else empty. */
  file: Buffer;
  /** Who is calling; on a public route there is nobody. */
  principal: Principal;
  /** What a route needs to check credentials itself. */
  request: Pick<Credentials, 'headers' | 'address'>;
  setHeader: (name: string, value: string) => void;
  /** Say who a public route turned out to be called by. */
  identify: (principal: Principal) => void;
}

type Infer<T, Fallback> = T extends z.ZodType ? z.output<T> : Fallback;
type NoFields = Record<never, never>;

export interface RouteSpec<
  P extends z.ZodType | undefined,
  Q extends z.ZodType | undefined,
  B extends z.ZodType | undefined,
> {
  method: Method;
  /** Below `/api/v1`, with `:name` parameters. */
  path: string;
  summary: string;
  tag: string;
  /**
   * The scope a token needs. `public` checks no credentials,
   * `authenticated` takes any valid ones.
   */
  access: Access;
  /**
   * How a token limited to some projects may call the route; without it,
   * not at all. `unrestricted` shows no project's data, `filtered` shows
   * only those of `principal.projects`, and a function names the one
   * project the request is about.
   */
  forProjects?:
    | 'unrestricted'
    | 'filtered'
    | ((
        context: RouteContext<
          Infer<P, NoFields>,
          Infer<Q, NoFields>,
          Infer<B, undefined>
        >
      ) => string | undefined | Promise<string | undefined>);
  /** A stream: also opened with a single-use `?ticket=`. */
  stream?: boolean;
  /** One strict object per part of the request the route takes. */
  params?: P;
  query?: Q;
  body?: B;
  /**
   * The body is a file, sent as `application/octet-stream` of at most
   * `maxBytes`: the handler gets it as `file`.
   */
  raw?: { maxBytes: number };
  /** What is answered; fields it doesn't name are never sent. */
  response: z.ZodType;
  /**
   * Answers with a file instead of JSON: the handler gives a `Download`, and
   * `response` isn't used.
   */
  download?: boolean;
  /** The status of a success; 200 unless said otherwise. */
  status?: number;
  /** The resource this route reads or changes, for `ETag` and `If-Match`. */
  version?: Versioned<Infer<P, NoFields>>;
  handler: (
    context: RouteContext<
      Infer<P, NoFields>,
      Infer<Q, NoFields>,
      Infer<B, undefined>
    >
  ) => unknown;
  /** Answers instead of `handler` a caller that takes server-sent events. */
  sse?: (
    context: RouteContext<
      Infer<P, NoFields>,
      Infer<Q, NoFields>,
      Infer<B, undefined>
    >,
    res: Response
  ) => Promise<void>;
  /** Answers an upgrade request; any other gets `handler`. */
  socket?: (
    context: RouteContext<
      Infer<P, NoFields>,
      Infer<Q, NoFields>,
      Infer<B, undefined>
    >,
    upgrade: Upgrade
  ) => Promise<void>;
}

/** A declared route, whatever its types. */
export type Route = RouteSpec<
  z.ZodType | undefined,
  z.ZodType | undefined,
  z.ZodType | undefined
>;

export function route<
  P extends z.ZodType | undefined = undefined,
  Q extends z.ZodType | undefined = undefined,
  B extends z.ZodType | undefined = undefined,
>(spec: RouteSpec<P, Q, B>): Route {
  return spec as unknown as Route;
}

/** What a route with `download` answers. */
export interface Download {
  name: string;
  /** What the bytes are, as the office found it: never from the name. */
  type: string;
  data: Buffer;
}

/** RFC 5987: a name of any letters in a header. */
function encodedName(name: string): string {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * Give a file so that no browser runs it or shows it as part of the site: it
 * is saved, kept as the type it is, and not cached.
 */
function sendFile(res: Response, { name, type, data }: Download): void {
  const plain = name.replace(/[^\x20-\x7e]|["\\%;]/g, '_');
  res.setHeader(
    'Content-Type',
    type.startsWith('text/') ? 'text/plain; charset=utf-8' : type
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${plain}"; filename*=UTF-8''${encodedName(name)}`
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(200).end(data);
}

const NoQuery = z.strictObject({});

/** Marks the express handlers made from a route declaration. */
export const DECLARED = Symbol('declared-route');

export interface DeclaredHandler {
  (req: Request, res: Response, next: NextFunction): Promise<void>;
  [DECLARED]: Route;
}

/** The names of the `:name` parameters in a path. */
export function pathParams(path: string): string[] {
  return Array.from(path.matchAll(/:(\w+)/g), m => m[1]!);
}

function etagOf(representation: unknown): string {
  const hash = createHash('sha256').update(canonicalJson(representation));
  return `"${hash.digest('base64url').slice(0, 27)}"`;
}

function parse<T>(
  schema: z.ZodType<T>,
  value: unknown,
  part: 'params' | 'query' | 'body'
): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const details = result.error.issues.map(issue => ({
    path: [part, ...issue.path.map(String)].join('.'),
    message: issue.message,
  }));
  throw new ApiError(
    'validation_error',
    `Validation failed: ${details.map(d => `${d.path}: ${d.message}`).join('; ')}`,
    details
  );
}

/** Run `work` after everything queued under the same key. */
class KeyedQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const result = (this.tails.get(key) ?? Promise.resolve()).then(work);
    const tail = result.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return result;
  }
}

function matches(header: string, etag: string): boolean {
  return header
    .split(',')
    .map(v => v.trim())
    .some(v => v === '*' || v === etag);
}

function hasBody(req: Request): boolean {
  const length = req.headers['content-length'];
  return (
    req.headers['transfer-encoding'] !== undefined ||
    (length !== undefined && length !== '0')
  );
}

const json = express.json({ limit: '256kb' });

/** Read the JSON body, once the caller is known. */
function readBody(req: Request, res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    json(req, res, (error?: unknown) => {
      if (error === undefined) resolve();
      else reject(error as Error);
    });
  });
}

/** Read a file; what is over `limit` is not kept, and the request is refused. */
function readFile(req: Request, res: Response, limit: number): Promise<void> {
  // Not unpacked: a small body could hold a huge one
  const raw = express.raw({ limit, inflate: false, type: () => true });
  return new Promise((resolve, reject) => {
    raw(req, res, (error?: unknown) => {
      if (error === undefined) resolve();
      else reject(error as Error);
    });
  });
}

/** Who may not call a route is turned away before anything is read. */
const NOBODY: Principal = {
  tokenId: '',
  name: 'nobody',
  scopes: [],
  via: 'token',
};

function requireScope(access: Access, principal: Principal): void {
  if (access === 'public' || access === 'authenticated') return;
  if (principal.scopes.includes(access)) return;
  throw new ApiError('forbidden', `This needs a token with scope "${access}"`);
}

/** Refuse a token limited to some projects anything outside them. */
function requireProjectAccess(
  spec: Route,
  { projects }: Principal,
  project: string | undefined
): void {
  const rule = spec.forProjects;
  if (projects === undefined || spec.access === 'public') return;
  if (rule === 'unrestricted' || rule === 'filtered') return;
  const named = typeof rule === 'function' ? project : undefined;
  if (named === undefined || !projects.includes(named)) {
    throw new ApiError('forbidden', 'This token is limited to other projects');
  }
}

/** The id a request was about: from its path, or the thing it made. */
function resourceId(
  params: Record<string, unknown>,
  result: unknown
): string | undefined {
  const made = result as { id?: unknown; projectId?: unknown } | undefined;
  const id = params['id'] ?? made?.id ?? made?.projectId;
  return typeof id === 'string' ? id : undefined;
}

/** What every route is mounted with. */
export interface Gate {
  auth: Authenticator;
  audit?: Audit;
  throttle?: Throttle;
}

function handlerFor(
  spec: Route,
  queue: KeyedQueue,
  { auth, audit = () => undefined, throttle }: Gate
): DeclaredHandler {
  const params = spec.params ?? z.strictObject({});
  const query = spec.query ?? NoQuery;
  const version = spec.version;

  /** Run the request; `seen` learns what it turns out to be about. */
  const handle = async (
    req: Request,
    res: Response,
    seen: {
      principal?: Principal;
      projectId?: string | undefined;
      result?: unknown;
    }
  ) => {
    const request = {
      headers: req.headers,
      address: req.ip ?? req.socket.remoteAddress ?? 'local',
    };
    const { ticket, ...rest } = req.query;
    const given = spec.stream === true ? rest : req.query;
    const principal =
      spec.access === 'public'
        ? NOBODY
        : await auth.authenticate({
            ...request,
            socket: req.socket,
            ticket: spec.stream === true ? ticket : undefined,
          });
    if (spec.access !== 'public') seen.principal = principal;
    if (spec.path.startsWith('/projects/:id')) {
      seen.projectId = req.params['id'] as string;
    }
    // The local socket is the owner's own; public routes count failures
    if (spec.access !== 'public' && principal.via !== 'socket') {
      await throttle?.(req, res, principal.tokenId);
    }
    requireScope(spec.access, principal);
    // A body that isn't JSON would otherwise be ignored without a word
    const wanted =
      spec.raw === undefined ? 'application/json' : 'application/octet-stream';
    if (hasBody(req) && typeof req.is(wanted) !== 'string') {
      throw new ApiError(
        'unsupported_media_type',
        `Request bodies must be ${wanted}`
      );
    }
    // A file is read last, once the caller may send it for this project
    if (spec.raw === undefined) await readBody(req, res);
    const context = {
      params: parse(params, req.params, 'params') as NoFields,
      query: parse(query, given, 'query') as never,
      body: undefined as never,
      file: Buffer.alloc(0) as Buffer,
      principal,
      request,
      setHeader: (name: string, value: string) => {
        res.setHeader(name, value);
      },
      identify: (caller: Principal) => {
        seen.principal = caller;
      },
    };
    if (spec.raw !== undefined) {
      // Below, after the project is checked
    } else if (spec.body !== undefined) {
      context.body = parse(spec.body, req.body ?? {}, 'body') as never;
    } else if (req.body !== undefined) {
      parse(z.strictObject({}), req.body, 'body');
    }

    // Looked up before the handler, which may delete what is asked about;
    // only needed to limit a token, or to record a change
    const rule = spec.forProjects;
    const project =
      typeof rule === 'function' &&
      (principal.projects !== undefined || spec.method !== 'get')
        ? await rule(context)
        : undefined;
    seen.projectId ??= project;
    requireProjectAccess(spec, principal, project);
    if (spec.raw !== undefined) {
      await readFile(req, res, spec.raw.maxBytes);
      const body: unknown = req.body;
      if (Buffer.isBuffer(body)) context.file = body;
    }

    /** The resource's version as it is now. */
    const current = async (): Promise<string | undefined> => {
      const found = await version?.load(context.params, context.query);
      return found === undefined
        ? undefined
        : etagOf(version?.schema.parse(found));
    };
    const send = (result: unknown) => {
      const status = spec.status ?? 200;
      const shown = spec.response.parse(result);
      seen.result = shown;
      const made = shown as { projectId?: unknown } | undefined;
      if (typeof made?.projectId === 'string') {
        seen.projectId ??= made.projectId;
      }
      // Only an answer that is the resource itself carries its version
      if (spec.response === version?.schema) {
        res.setHeader('ETag', etagOf(shown));
      }
      res.status(status).json(shown);
    };

    if (spec.socket !== undefined) {
      const upgrade = upgradeOf(req);
      if (upgrade !== undefined) {
        await spec.socket(context, upgrade);
        return;
      }
    }
    // `*/*`, as curl sends, takes the stream
    if (
      spec.sse !== undefined &&
      // A `HEAD` request would hold a stream open and see nothing of it
      req.method === 'GET' &&
      req.accepts(['text/event-stream', 'application/json']) ===
        'text/event-stream'
    ) {
      await spec.sse(context, res);
      return;
    }

    if (spec.download === true) {
      sendFile(res, (await spec.handler(context)) as Download);
      return;
    }
    if (version === undefined || spec.method === 'get') {
      send(await spec.handler(context));
      return;
    }
    await queue.run(version.key(context.params), async () => {
      const expected = req.headers['if-match'];
      if (expected !== undefined) {
        const etag = await current();
        if (etag === undefined || !matches(expected, etag)) {
          throw new ApiError(
            'precondition_failed',
            'The resource has changed since you read it (If-Match)'
          );
        }
      }
      send(await spec.handler(context));
    });
  };

  const declared = (async (req, res, next) => {
    const seen: Parameters<typeof handle>[2] = {};
    /** Every attempt to change something is attributed to its token. */
    const record = (status: number) => {
      const { principal } = seen;
      // What was only told to slow down would flood the log
      if (spec.method === 'get' || principal === undefined) return;
      if (status === 429) return;
      const path = req.originalUrl.split('?')[0] ?? req.originalUrl;
      audit(
        {
          method: spec.method.toUpperCase(),
          path,
          route: spec.path,
          resourceId: resourceId(req.params, seen.result),
          status,
          token: principal.name,
          tokenId: principal.tokenId,
        },
        seen.projectId
      );
    };
    try {
      await handle(req, res, seen);
      record(res.statusCode);
    } catch (error) {
      record(toApiError(error).status);
      if (error instanceof z.ZodError) {
        // Only responses are parsed outside `parse`: our fault
        Logger.error('API Server: a response did not match its schema', {
          route: `${spec.method.toUpperCase()} ${spec.path}`,
          issues: error.issues,
        });
      }
      next(error);
    }
  }) as DeclaredHandler;
  declared[DECLARED] = spec;
  return declared;
}

/** A router serving the declared routes. */
export function mountRoutes(routes: readonly Route[], gate: Gate): Router {
  const router = Router();
  const queue = new KeyedQueue();
  for (const spec of routes) {
    const declared = Object.keys(
      spec.params instanceof z.ZodObject ? spec.params.shape : {}
    );
    const inPath = pathParams(spec.path);
    if (declared.sort().join() !== inPath.sort().join()) {
      throw new Error(`Params of ${spec.path} don't match its schema`);
    }
    router[spec.method](spec.path, handlerFor(spec, queue, gate));
  }
  return router;
}

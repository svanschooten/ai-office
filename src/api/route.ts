/**
 * Routes are declared with the schemas of everything they take and return.
 * Mounting them validates requests and shapes responses; handlers only ever
 * see the validated values, and the OpenAPI spec is made from the same
 * declarations.
 */
import { createHash } from 'crypto';
import { Request, Response, Router, NextFunction } from 'express';
import { z } from 'zod';
import { canonicalJson } from '../core/events';
import { Logger } from '../core/logger';
import { ApiError } from './errors';

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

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
  /** One strict object per part of the request the route takes. */
  params?: P;
  query?: Q;
  body?: B;
  /** What is answered; fields it doesn't name are never sent. */
  response: z.ZodType;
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

export const NoQuery = z.strictObject({});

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

export function etagOf(representation: unknown): string {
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

function handlerFor(spec: Route, queue: KeyedQueue): DeclaredHandler {
  const params = spec.params ?? z.strictObject({});
  const query = spec.query ?? NoQuery;
  const version = spec.version;

  const handle = async (req: Request, res: Response) => {
    // A body that isn't JSON would otherwise be ignored without a word
    if (hasBody(req) && !req.is('application/json')) {
      throw new ApiError(
        'unsupported_media_type',
        'Request bodies must be application/json'
      );
    }
    const context = {
      params: parse(params, req.params, 'params') as NoFields,
      query: parse(query, req.query, 'query') as never,
      body: undefined as never,
    };
    if (spec.body !== undefined) {
      context.body = parse(spec.body, req.body ?? {}, 'body') as never;
    } else if (req.body !== undefined) {
      parse(z.strictObject({}), req.body, 'body');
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
      // Only an answer that is the resource itself carries its version
      if (version !== undefined && spec.response === version.schema) {
        res.setHeader('ETag', etagOf(shown));
      }
      res.status(status).json(shown);
    };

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
    try {
      await handle(req, res);
    } catch (error) {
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
export function mountRoutes(routes: readonly Route[]): Router {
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
    router[spec.method](spec.path, handlerFor(spec, queue));
  }
  return router;
}

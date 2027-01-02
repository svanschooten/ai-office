/** The OpenAPI 3.1 description of the API, made from the route declarations. */
import { z } from 'zod';
import { SESSION_COOKIE } from './auth/authenticator';
import { ErrorSchema } from './errors';
import { pathParams, Route } from './route';
import { apiRoutes, ApiDeps } from './routes';

type Json = Record<string, unknown>;

/** Either credential, with the scope its token needs. */
function securityFor(spec: Route): Json[] {
  if (spec.access === 'public') return [];
  const scopes = spec.access === 'authenticated' ? [] : [spec.access];
  return [
    { bearerAuth: scopes },
    { sessionCookie: scopes },
    ...(spec.stream === true ? [{ streamTicket: scopes }] : []),
  ];
}

/** Move a schema's named definitions into the shared components. */
function toSchema(
  schema: z.ZodType,
  io: 'input' | 'output',
  components: Json
): Json {
  const {
    $schema: _dialect,
    $defs,
    id,
    ...json
  } = z.toJSONSchema(schema, { io }) as Json;
  const refer = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(refer);
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== 'id')
        .map(([key, v]) => [
          key,
          key === '$ref' && typeof v === 'string'
            ? v.replace('#/$defs/', '#/components/schemas/')
            : key === 'properties'
              ? referProperties(v as Json)
              : refer(v),
        ])
    );
  };
  // Property names are data: one may well be called `id`
  const referProperties = (properties: Json): Json =>
    Object.fromEntries(
      Object.entries(properties).map(([name, v]) => [name, refer(v)])
    );

  for (const [name, definition] of Object.entries(($defs ?? {}) as Json)) {
    components[name] = refer(definition);
  }
  const body = refer(json) as Json;
  if (typeof id !== 'string') return body;
  components[id] = body;
  return { $ref: `#/components/schemas/${id}` };
}

function parameters(spec: Route): Json[] {
  const of = (schema: z.ZodType | undefined, where: 'path' | 'query') => {
    if (schema === undefined) return [];
    const json = z.toJSONSchema(schema, { io: 'input' }) as Json;
    const required = (json['required'] ?? []) as string[];
    return Object.entries((json['properties'] ?? {}) as Json).map(
      ([name, property]) => ({
        name,
        in: where,
        required: where === 'path' || required.includes(name),
        schema: property,
      })
    );
  };
  return [...of(spec.params, 'path'), ...of(spec.query, 'query')];
}

const json = (schema: Json) => ({ 'application/json': { schema } });

function operationId(spec: Route): string {
  const words = spec.path
    .split(/[/\-.]/)
    .filter(Boolean)
    .map(part => (part.startsWith(':') ? `by-${part.slice(1)}` : part))
    .flatMap(part => part.split('-'))
    .map(word => word.charAt(0).toUpperCase() + word.slice(1));
  return `${spec.method}${words.join('')}`;
}

function operation(spec: Route, components: Json): Json {
  const error = toSchema(ErrorSchema, 'output', components);
  const found = parameters(spec);
  if (spec.version !== undefined && spec.method !== 'get') {
    found.push({
      name: 'If-Match',
      in: 'header',
      required: false,
      schema: { type: 'string' },
    });
  }
  const failure = (description: string) => ({
    description,
    content: json(error),
  });
  return {
    operationId: operationId(spec),
    summary: spec.summary,
    tags: [spec.tag],
    security: securityFor(spec),
    ...(found.length === 0 ? {} : { parameters: found }),
    ...(spec.raw === undefined
      ? {}
      : {
          requestBody: {
            required: true,
            content: {
              'application/octet-stream': {
                schema: { type: 'string', format: 'binary' },
              },
            },
          },
        }),
    ...(spec.body === undefined
      ? {}
      : {
          requestBody: {
            required: !spec.body.safeParse({}).success,
            content: json(toSchema(spec.body, 'input', components)),
          },
        }),
    responses: {
      [spec.socket === undefined ? (spec.status ?? 200) : 101]: {
        description:
          spec.socket === undefined
            ? 'Success'
            : 'Switching protocols; each message is an event',
        ...(spec.response === spec.version?.schema
          ? { headers: { ETag: { schema: { type: 'string' } } } }
          : {}),
        content: {
          ...(spec.download === true
            ? {
                'application/octet-stream': {
                  schema: { type: 'string', format: 'binary' },
                },
              }
            : json(toSchema(spec.response, 'output', components))),
          ...(spec.sse === undefined
            ? {}
            : {
                'text/event-stream': {
                  schema: {
                    type: 'string',
                    description:
                      'One `id:` (the seq) and `data:` (an Event as JSON) per event, and `: ping` comments. Resume with `Last-Event-ID` or `?since=`. See docs/events.md.',
                  },
                },
              }),
        },
      },
      default: failure('Any error'),
      ...(spec.version !== undefined && spec.method !== 'get'
        ? { 412: failure('The resource has changed since it was read') }
        : {}),
    },
  };
}

export function buildOpenApi(routes: readonly Route[] = allRoutes()): Json {
  const components: Json = {};
  const paths: Record<string, Json> = {};
  for (const spec of routes) {
    let path = spec.path;
    for (const name of pathParams(path)) {
      path = path.replace(`:${name}`, `{${name}}`);
    }
    paths[path] = {
      ...paths[path],
      [spec.method]: operation(spec, components),
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'AI.Office Daemon API',
      version: '1.0.0',
      description:
        'Manage the AI.Office daemon: projects, teams, workers, messages and backends. Each operation names the token scope it needs. Lists take `cursor` and `limit` and answer `{ items, nextCursor }`. Errors are `{ error: { code, message, details? } }`.',
    },
    servers: [
      { url: 'http://localhost:5300/api/v1', description: 'Local daemon' },
    ],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer' },
        sessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: SESSION_COOKIE,
          description:
            'From `POST /auth/session`; needs an `X-Requested-With` header.',
        },
        streamTicket: {
          type: 'apiKey',
          in: 'query',
          name: 'ticket',
          description: 'From `POST /auth/stream-ticket`; works once.',
        },
      },
      schemas: Object.fromEntries(
        Object.entries(components).sort(([a], [b]) => a.localeCompare(b))
      ),
    },
  };
}

/** The routes as declared; describing them calls no service. */
export function allRoutes(): Route[] {
  const none = new Proxy({}, { get: () => undefined });
  return apiRoutes({
    daemon: none,
    office: none,
    ceo: none,
    backends: none,
    backendService: none,
    events: none,
    auth: none,
    workspace: { denied: [] },
  } as unknown as ApiDeps);
}

/** The text of `openapi.json`. */
export function openApiText(): string {
  return `${JSON.stringify(buildOpenApi(), null, 2)}\n`;
}

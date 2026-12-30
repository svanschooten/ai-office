/**
 * Connections (ADR-033): MCP servers whose tools workers get in the projects
 * you give them to. No answer holds a key.
 */
import { z } from 'zod';
import { checkKeyVariable } from '@svanschooten/ai-office-core/config/key-variables';
import {
  CONNECTION_ID,
  CONNECTION_SERVICES,
  CONNECTION_SERVICE_IDS,
} from '@svanschooten/ai-office-core/connections';
import { ValidationError } from '@svanschooten/ai-office-core/errors';
import { PageQuery, pageOf, paginate } from '../pagination';
import { route, type Route } from '../route';
import {
  ConnectionResource,
  ConnectionServiceResource,
  OutgoingResource,
  ProjectConnectionsResource,
  Success,
} from '../schemas/resources';
import { IdParams, done } from './common';
import type { ApiDeps } from './deps';
import { Grants } from './grants';

const tag = 'connections';

const Id = z
  .string()
  .regex(CONNECTION_ID, 'use at most 20 small letters, digits and dashes');
const Params = z.strictObject({ id: Id });

const key = {
  /** Kept in secrets.yaml, readable by the office's user alone. */
  api_key: z.string().trim().min(1).max(10_000).optional(),
  /** Or the environment variable the daemon reads the key from. */
  api_key_env: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .optional(),
};

const NewBody = z
  .strictObject({
    id: Id,
    /** One the office knows the address of. */
    service: z.enum(CONNECTION_SERVICE_IDS).optional(),
    /** Or the address of an MCP server (Streamable HTTP). */
    url: z
      .url({ protocol: /^https?$/ })
      .max(2000)
      .optional(),
    /** Its address may be of the office's computer or the local network. */
    local: z.boolean().optional(),
    ...key,
  })
  .refine(b => (b.service === undefined) !== (b.url === undefined), {
    message: 'names a service or a url, not both',
  });

const ToolsBody = z.strictObject({
  tools: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(500),
        /** On is saying that it only reads: it is then used unasked. */
        on: z.boolean(),
        /** The version you saw, needed to turn it on. */
        version: z.string().max(100).optional(),
      })
    )
    .min(1)
    .max(500),
});

const GiveBody = z.strictObject({
  connections: Grants,
  /** Whether workers may use the web, also from a sandbox. */
  web: z.boolean(),
});

/** The variable a client names may be sent there, and is the only key. */
function checkKey(
  deps: ApiDeps,
  url: string,
  {
    api_key: given,
    api_key_env: name,
  }: Pick<z.output<typeof NewBody>, 'api_key' | 'api_key_env'>
): void {
  if (name === undefined) return;
  if (given !== undefined) {
    throw new ValidationError(
      'api_key',
      'give a key or an environment variable, not both'
    );
  }
  const { origin } = new URL(url);
  const own = Object.values(CONNECTION_SERVICES).some(
    s => s.env === name && new URL(s.url).origin === origin
  );
  checkKeyVariable(name, origin, own, deps.keyVariablesFile);
}

export function connectionRoutes(deps: ApiDeps): Route[] {
  const { connections } = deps;
  return [
    route({
      method: 'get',
      path: '/connections',
      summary: 'The connections, with their tools as you agreed to them',
      tag,
      access: 'read',
      query: PageQuery,
      response: pageOf(ConnectionResource),
      handler: async ({ query }) =>
        paginate(await connections.list(), query, c => c.id),
    }),
    route({
      method: 'get',
      path: '/connection-services',
      summary: 'The services the office knows the address of',
      tag,
      access: 'admin',
      response: z.object({ services: z.array(ConnectionServiceResource) }),
      handler: () => ({
        services: CONNECTION_SERVICE_IDS.map(id => {
          const service = CONNECTION_SERVICES[id];
          const { name, url, env, keysUrl, keyAdvice } = service;
          return {
            ...('auth' in service
              ? { sign_in: service.auth, client_set: deps.signIns.hasClient() }
              : {}),
            id,
            name,
            url,
            env,
            env_set: (process.env[env] ?? '') !== '',
            keys_url: keysUrl,
            key_advice: keyAdvice,
          };
        }),
      }),
    }),
    route({
      method: 'post',
      path: '/connections',
      summary:
        'Add an MCP server and read its tools, which are all off at first',
      tag,
      access: 'admin',
      body: NewBody,
      status: 201,
      response: ConnectionResource,
      handler: ({ body }) => {
        const known = body.service && CONNECTION_SERVICES[body.service];
        if (known && 'auth' in known) {
          throw new ValidationError(
            'service',
            `${known.name} signs in with Google: use POST /connections/sign-in`
          );
        }
        const url = body.url ?? CONNECTION_SERVICES[body.service!].url;
        const { username, password } = new URL(url);
        if (username !== '' || password !== '') {
          throw new ValidationError('url', 'must not hold a user or password');
        }
        checkKey(deps, url, body);
        return connections.add({
          id: body.id,
          url,
          local: body.local,
          key: body.api_key,
          keyEnv: body.api_key_env,
        });
      },
    }),
    route({
      method: 'get',
      path: '/connections/:id',
      summary: 'A connection',
      tag,
      access: 'read',
      params: Params,
      response: ConnectionResource,
      handler: ({ params }) => connections.get(params.id),
    }),
    route({
      method: 'patch',
      path: '/connections/:id',
      summary: 'Give a connection another key, which is tried first',
      tag,
      access: 'admin',
      params: Params,
      body: z.strictObject(key),
      response: ConnectionResource,
      handler: async ({ params, body }) => {
        checkKey(deps, (await connections.get(params.id)).url, body);
        return connections.setKey(params.id, {
          key: body.api_key,
          keyEnv: body.api_key_env,
        });
      },
    }),
    route({
      method: 'delete',
      path: '/connections/:id',
      summary: 'Remove a connection and its key; projects lose its tools',
      tag,
      access: 'admin',
      params: Params,
      response: Success,
      handler: async ({ params }) => {
        await connections.remove(params.id);
        return done;
      },
    }),
    route({
      method: 'post',
      path: '/connections/:id/check',
      summary: 'Read the tools of a connection again; one that changed is off',
      tag,
      access: 'admin',
      params: Params,
      response: ConnectionResource,
      handler: ({ params }) => connections.check(params.id),
    }),
    route({
      method: 'put',
      path: '/connections/:id/tools',
      summary: 'Turn tools that read on or off; the others stay as they are',
      tag,
      access: 'admin',
      params: Params,
      body: ToolsBody,
      response: ConnectionResource,
      handler: ({ params, body }) =>
        connections.setTools(params.id, body.tools),
    }),
    route({
      method: 'get',
      path: '/projects/:id/connections',
      summary: 'What a project has from outside',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: ProjectConnectionsResource,
      handler: ({ params }) => connections.ofProject(params.id),
    }),
    route({
      method: 'put',
      path: '/projects/:id/connections',
      summary:
        'Give a project these connections and no other, from the next turn of its workers on',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: GiveBody,
      response: ProjectConnectionsResource,
      handler: ({ params, body }) => connections.give(params.id, body),
    }),
    route({
      method: 'get',
      path: '/projects/:id/outgoing',
      summary:
        'What workers sent to connections and the web since the project had a connection, the newest first',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: PageQuery,
      response: pageOf(OutgoingResource),
      handler: async ({ params, query }) =>
        paginate(await connections.outgoing(params.id), query, o =>
          String(1e12 - o.number)
        ),
    }),
  ];
}

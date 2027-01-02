/** The API as a contract: every route declared, described and committed. */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { Validator } from '@seriousme/openapi-schema-validator';
import { z } from 'zod';
import { HttpServer } from '../../src/api/http-server';
import { allRoutes, buildOpenApi, openApiText } from '../../src/api/openapi';
import { DECLARED, pathParams, Route } from '../../src/api/route';
import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import { SCOPES } from '@svanschooten/ai-office-core/auth';
import { resolve as resolvePath } from 'path';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

const CONTRACT_OPENAPI = resolvePath(
  __dirname,
  '../../../contract/openapi.json'
);

/** What an express router is made of. */
interface Layer {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: { handle: { [DECLARED]?: Route } }[];
  };
  handle: { stack?: Layer[] };
}

function walk(stack: Layer[]): NonNullable<Layer['route']>[] {
  return stack.flatMap(layer =>
    layer.route !== undefined ? [layer.route] : walk(layer.handle.stack ?? [])
  );
}

function mountedRoutes() {
  const app = new HttpServer(
    testApiDeps({
      auth: {} as never,
      daemon: { stop: async () => undefined },
      office: {} as never,
      ceo: {} as never,
      backends: new BackendsStore({ backends: {} }),
    })
  ).getApp();
  return walk((app as unknown as { router: { stack: Layer[] } }).router.stack);
}

/** Whether an object schema refuses fields it doesn't name. */
function isStrict(schema: z.ZodType): boolean {
  const json = z.toJSONSchema(schema, { io: 'input' });
  const options = (json.oneOf ?? json.anyOf ?? [json]) as {
    additionalProperties?: unknown;
  }[];
  return options.every(o => o.additionalProperties === false);
}

describe('API contract', () => {
  it('serves only declared routes, apart from /health', () => {
    const routes = mountedRoutes();
    const undeclared = routes
      .filter(r => r.stack.some(l => l.handle[DECLARED] === undefined))
      .map(r => r.path);
    expect(undeclared).toEqual(['/health']);
    expect(routes.length).toBe(allRoutes().length + 1);
  });

  it('declares a scope for every route of the router', () => {
    // The liveness check at the root is not part of the API
    const api = mountedRoutes().filter(
      r => r.stack[0]!.handle[DECLARED] !== undefined
    );
    expect(api.length).toBe(allRoutes().length);
    for (const { path, stack } of api) {
      expect([...SCOPES, 'public', 'authenticated'], path).toContain(
        stack.at(-1)!.handle[DECLARED]?.access
      );
    }
  });

  // Each of these shows or changes nothing outside a token's projects
  it('opens few routes to limited tokens without naming a project', () => {
    const open = allRoutes()
      .filter(r => typeof r.forProjects === 'string')
      .map(r => `${r.forProjects} ${r.method} ${r.path}`)
      .sort();
    expect(open).toEqual([
      'filtered get /connection-calls',
      'filtered get /events',
      'filtered get /inbox',
      'filtered get /lessons/proposals',
      'filtered get /messages',
      'filtered get /notifications',
      'filtered get /office/snapshot',
      'filtered get /projects',
      'filtered get /projects/results',
      'filtered get /staff-requests',
      'filtered get /workers',
      'filtered get /ws',
      'unrestricted delete /auth/session',
      'unrestricted delete /notifications/phone',
      // Only the caller's own files that weren't sent
      'unrestricted delete /uploads/:id',
      'unrestricted get /notifications/phone',
      'unrestricted get /office/execution',
      'unrestricted get /openapi.json',
      'unrestricted post /auth/sign-in-link',
      'unrestricted post /auth/stream-ticket',
      'unrestricted post /desktop/proof',
      'unrestricted post /notifications/phone/test',
      'unrestricted put /notifications/phone',
      'unrestricted put /uploads/:id/copy',
    ]);
  });

  it('has a strict schema for everything a route takes', () => {
    for (const spec of allRoutes()) {
      const name = `${spec.method} ${spec.path}`;
      expect(spec.response, name).toBeDefined();
      if (pathParams(spec.path).length > 0) {
        expect(isStrict(spec.params!), name).toBe(true);
      }
      if (spec.query !== undefined) {
        expect(isStrict(spec.query), name).toBe(true);
      }
      if (spec.body !== undefined) {
        expect(isStrict(spec.body), name).toBe(true);
      }
    }
  });

  // Handlers are only given validated values: nothing else may read a body
  it('reads request bodies in one place', () => {
    const api = path.resolve('packages/daemon/src/api');
    const readers = (fs.readdirSync(api, { recursive: true }) as string[])
      .filter(file => file.endsWith('.ts'))
      .filter(file =>
        /\breq\.body\b/.test(fs.readFileSync(path.join(api, file), 'utf8'))
      );
    expect(readers).toEqual(['route.ts']);
  });

  it('is described by valid OpenAPI 3.1', async () => {
    const result = await new Validator().validate(buildOpenApi());
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('gives every operation its own id', () => {
    const paths = buildOpenApi()['paths'] as Record<
      string,
      Record<string, { operationId: string }>
    >;
    const ids = Object.values(paths).flatMap(operations =>
      Object.values(operations).map(o => o.operationId)
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('refers only to components that exist', () => {
    const document = buildOpenApi();
    const names = Object.keys(
      (document['components'] as { schemas: object }).schemas
    );
    const refs = JSON.stringify(document).matchAll(/"\$ref":"([^"]+)"/g);
    for (const [, ref] of refs) {
      expect(ref).toMatch(/^#\/components\/schemas\//);
      expect(names).toContain(ref!.split('/').at(-1));
    }
  });

  it('is committed up to date (npm run generate:openapi)', () => {
    expect(fs.readFileSync(CONTRACT_OPENAPI, 'utf8')).toBe(openApiText());
  });
});

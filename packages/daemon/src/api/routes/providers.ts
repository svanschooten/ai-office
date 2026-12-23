import { z } from 'zod';
import {
  findProvider,
  isEmbeddingModel,
  PROVIDERS,
  providerOf,
  providerPricing,
} from '@ai-office/core/config/providers';
import { NotFoundError, ValidationError } from '@ai-office/core/errors';
import { Route, route } from '../route';
import {
  BackendResource,
  BackendTestResource,
  ModelResource,
  ProviderResource,
} from '../schemas/resources';
import { IdParams } from './common';
import type { ApiDeps } from './deps';

const ConnectBody = z.strictObject({
  /** The backend to create or change; the provider's id by default. */
  backend_id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._-]*$/, 'lowercase letters, digits, ., _ and -')
    .max(100)
    .optional(),
  /**
   * Where it listens. For a local server, its default address when not
   * given and the backend has none.
   */
  url: z
    .url({
      protocol: /^https?$/,
      error: 'a full address, starting with http:// or https://',
    })
    .max(2000)
    .optional(),
  /**
   * A key to keep in secrets.yaml, readable by the office's user alone.
   * Without it or `api_key_env`, a backend that has a key keeps it, unless
   * `url` is another server: then a stored one must be given again. A new
   * one uses the provider's variable, if the daemon has it. `null` removes
   * the key of a local server.
   */
  api_key: z.string().min(1).max(1000).nullable().optional(),
  /** Or the environment variable the daemon reads the key from. */
  api_key_env: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .optional(),
});

export function providerRoutes(deps: ApiDeps): Route[] {
  const tag = 'backends';
  const env = process.env;

  const provider = (id: string) => {
    const found = findProvider(id);
    if (found === undefined) throw new NotFoundError('Provider', id);
    return found;
  };

  return [
    route({
      method: 'get',
      path: '/providers',
      summary:
        'Providers that can be connected in one step: hosted ones with an API key, local servers by their address',
      tag,
      access: 'admin',
      response: z.object({ items: z.array(ProviderResource) }),
      handler: () => ({
        items: PROVIDERS.map(p => ({
          ...p,
          env_set: p.env !== undefined && (env[p.env] ?? '') !== '',
          backends: deps.backends
            .listRedacted()
            .filter(b => providerOf(b.id, b)?.id === p.id)
            .map(b => b.id),
        })),
      }),
    }),
    route({
      method: 'post',
      path: '/providers/:id/connect',
      summary:
        'Set up a backend for a provider with a key or its address, test it and list its models',
      tag,
      access: 'admin',
      params: IdParams,
      body: ConnectBody,
      response: z.object({
        backend: BackendResource,
        /** Whether it was added, not changed. */
        created: z.boolean(),
        test: BackendTestResource,
        /** What agents can run on, without embedding models; the recommended ones first. */
        models: z.array(ModelResource),
      }),
      handler: async ({ params, body }) => {
        const preset = provider(params.id);
        if (body.api_key !== undefined && body.api_key_env !== undefined) {
          throw new ValidationError(
            'api_key',
            'give a key or an environment variable, not both'
          );
        }
        const id = body.backend_id ?? preset.id;
        const existing = deps.backends.getRedacted(id);
        if (existing !== undefined && existing.type !== preset.type) {
          throw new ValidationError(
            'backend_id',
            `${id} is a ${existing.type} backend, not ${preset.name}`
          );
        }
        const local = preset.kind === 'local';
        if (body.api_key === null && !local) {
          throw new ValidationError('api_key', `${preset.name} needs a key`);
        }
        // Neither, for a backend that has a key, or a local server: keep
        // what it has. Else the provider's own variable, if the daemon has it
        const keep =
          body.api_key === undefined &&
          body.api_key_env === undefined &&
          (existing?.has_api_key === true || local);
        const presetEnv =
          preset.env !== undefined && (env[preset.env] ?? '') !== ''
            ? preset.env
            : undefined;
        const keyEnv =
          body.api_key === undefined && !keep
            ? (body.api_key_env ?? presetEnv)
            : undefined;
        if (body.api_key === undefined && keyEnv === undefined && !keep) {
          throw new ValidationError(
            'api_key',
            `give a key, or set ${preset.env ?? 'its variable'} where the daemon runs`
          );
        }
        const url = body.url ?? existing?.url ?? preset.url;
        if (local && url === undefined) {
          throw new ValidationError(
            'url',
            'give the address of the server, such as http://localhost:8080/v1'
          );
        }
        const key = keep
          ? {}
          : body.api_key === undefined
            ? { api_key_env: keyEnv, api_key: null }
            : // A key, or null for none
              { api_key: body.api_key, api_key_env: null };
        const pricing = { ...providerPricing(preset), ...existing?.pricing };
        if (existing === undefined) {
          deps.backends.add(id, {
            type: preset.type,
            ...(url === undefined ? {} : { url }),
            ...(typeof body.api_key === 'string'
              ? { api_key: body.api_key }
              : keyEnv !== undefined
                ? { api_key_env: keyEnv }
                : {}),
            ...(Object.keys(pricing).length > 0 ? { pricing } : {}),
          });
        } else {
          deps.backends.update(id, {
            ...key,
            ...(body.url === undefined ? {} : { url: body.url }),
            ...(Object.keys(pricing).length > 0 ? { pricing } : {}),
          });
        }
        await deps.events.emit({
          type: 'config.updated',
          actor: 'api',
          data: {
            file: 'backends.yaml',
            key: id,
            action: existing === undefined ? 'add' : 'update',
          },
        });
        deps.scheduler.resumeBackend(id);

        const test = await deps.backendService.test(id);
        let models: z.output<typeof ModelResource>[] = [];
        if (test.ok) {
          await deps.providerConnected();
          const listed = await deps.backendService
            .listModels(id)
            .catch(() => []);
          const rank = (m: { id: string }) => {
            const i = preset.models.findIndex(p => p.id === m.id);
            return i === -1 ? preset.models.length : i;
          };
          models = listed
            .filter(m => !isEmbeddingModel(m.id))
            .map(m => ({ ...m }))
            .sort((a, b) => rank(a) - rank(b));
        }
        return {
          backend: deps.backends.getRedacted(id)!,
          created: existing === undefined,
          test,
          models,
        };
      },
    }),
  ];
}

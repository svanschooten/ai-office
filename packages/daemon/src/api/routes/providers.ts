import { z } from 'zod';
import {
  findProvider,
  isEmbeddingModel,
  type Provider,
  PROVIDERS,
  providerOf,
  providerPricing,
} from '@svanschooten/ai-office-core/config/providers';
import type { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import {
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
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

type ConnectRequest = z.output<typeof ConnectBody>;
type Existing = ReturnType<BackendsStore['getRedacted']>;

/** Refuse what doesn't go together, or with the provider or the backend. */
function checkRequest(
  preset: Provider,
  id: string,
  body: ConnectRequest,
  existing: Existing
): void {
  if (body.api_key !== undefined && body.api_key_env !== undefined) {
    throw new ValidationError(
      'api_key',
      'give a key or an environment variable, not both'
    );
  }
  if (existing !== undefined && existing.type !== preset.type) {
    throw new ValidationError(
      'backend_id',
      `${id} is a ${existing.type} backend, not ${preset.name}`
    );
  }
  if (body.api_key === null && preset.kind !== 'local') {
    throw new ValidationError('api_key', `${preset.name} needs a key`);
  }
}

/** A key, or the variable it is in; null takes one away. */
interface KeyChange {
  api_key?: string | null;
  api_key_env?: string | null;
}

/** What to do with the backend's key; nothing, to keep what it has. */
function keyChange(
  preset: Provider,
  body: ConnectRequest,
  existing: Existing
): KeyChange {
  if (body.api_key !== undefined) {
    return { api_key: body.api_key, api_key_env: null };
  }
  if (body.api_key_env !== undefined) {
    return { api_key_env: body.api_key_env, api_key: null };
  }
  // Neither: a backend that has a key, or a local server, keeps what it has
  if (existing?.has_api_key === true || preset.kind === 'local') return {};
  // Else the provider's own variable, if the daemon has it
  if (preset.env !== undefined && isSet(preset.env)) {
    return { api_key_env: preset.env, api_key: null };
  }
  throw new ValidationError(
    'api_key',
    `give a key, or set ${preset.env ?? 'its variable'} where the daemon runs`
  );
}

function isSet(variable: string): boolean {
  return (process.env[variable] ?? '') !== '';
}

/** Add the provider's backend, or change the one there is. */
function saveBackend(
  backends: BackendsStore,
  preset: Provider,
  id: string,
  body: ConnectRequest,
  existing: Existing
): void {
  const key = keyChange(preset, body, existing);
  const url = body.url ?? existing?.url ?? preset.url;
  if (preset.kind === 'local' && url === undefined) {
    throw new ValidationError(
      'url',
      'give the address of the server, such as http://localhost:8080/v1'
    );
  }
  const prices = { ...providerPricing(preset), ...existing?.pricing };
  const pricing = Object.keys(prices).length > 0 ? { pricing: prices } : {};
  if (existing !== undefined) {
    backends.update(id, {
      ...key,
      ...(body.url === undefined ? {} : { url: body.url }),
      ...pricing,
    });
    return;
  }
  backends.add(id, {
    type: preset.type,
    ...(url === undefined ? {} : { url }),
    // A new one has nothing to take away
    ...(typeof key.api_key === 'string' ? { api_key: key.api_key } : {}),
    ...(typeof key.api_key_env === 'string'
      ? { api_key_env: key.api_key_env }
      : {}),
    ...pricing,
    // A server on your own hardware: more at once only queues, and a small
    // model can write without end
    ...(preset.id === 'lmstudio' || preset.id === 'ollama'
      ? { limits: { max_concurrent: 2, max_tokens_per_call: 4096 } }
      : {}),
  });
}

/** The models agents can run on, the recommended ones first. */
async function agentModels(
  deps: ApiDeps,
  preset: Provider,
  id: string
): Promise<z.output<typeof ModelResource>[]> {
  const listed = await deps.backendService.listModels(id).catch(() => []);
  const rank = (m: { id: string }) => {
    const i = preset.models.findIndex(p => p.id === m.id);
    return i === -1 ? preset.models.length : i;
  };
  return listed
    .filter(m => !isEmbeddingModel(m.id))
    .map(m => ({ ...m }))
    .sort((a, b) => rank(a) - rank(b));
}

export function providerRoutes(deps: ApiDeps): Route[] {
  const tag = 'backends';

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
          env_set: p.env !== undefined && isSet(p.env),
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
        const id = body.backend_id ?? preset.id;
        const existing = deps.backends.getRedacted(id);
        checkRequest(preset, id, body, existing);
        saveBackend(deps.backends, preset, id, body, existing);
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
        if (test.ok) await deps.providerConnected();
        const models = test.ok ? await agentModels(deps, preset, id) : [];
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

import { z } from 'zod';
import {
  BackendSchema,
  PROVIDER_BACKEND_TYPES,
} from '@svanschooten/ai-office-core/config/schemas';
import {
  NotFoundError,
  UpstreamError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { PageQuery, pageOf, paginate } from '../pagination';
import { ApiError } from '../errors';
import { Route, route, Versioned } from '../route';
import {
  BackendCreditResource,
  BackendResource,
  BackendTestResource,
  ModelResource,
  Success,
} from '../schemas/resources';
import { CreditReader } from '../../runtime/backends/credit';
import { IdParams } from './common';
import type { ApiDeps } from './deps';

// A `fake` backend reads and writes files of the host's choosing: only
// `backends.yaml` can set one up
const {
  script: _script,
  record: _record,
  ...providerFields
} = BackendSchema.shape;
const fields = { ...providerFields, type: z.enum(PROVIDER_BACKEND_TYPES) };

const CreateBody = z.strictObject({
  ...fields,
  id: z.string().min(1).max(100),
  // The default is the store's to apply
  timeout: z.number().int().optional(),
});

/** Any field may change; `null` removes it. */
const PatchBody = z.strictObject({
  type: fields.type.optional(),
  url: fields.url.unwrap().nullable().optional(),
  api_key: z.string().nullable().optional(),
  api_key_env: fields.api_key_env.unwrap().nullable().optional(),
  priority: fields.priority.unwrap().nullable().optional(),
  timeout: z.number().int().nullable().optional(),
  limits: fields.limits.unwrap().nullable().optional(),
  pricing: fields.pricing.unwrap().nullable().optional(),
  vision_models: fields.vision_models.unwrap().nullable().optional(),
  private_models: fields.private_models.unwrap().nullable().optional(),
});

export function backendRoutes(deps: ApiDeps): Route[] {
  const { backends, backendService, events } = deps;
  const tag = 'backends';
  const reader = new CreditReader(backends);

  const required = (id: string) => {
    const backend = backends.getRedacted(id);
    if (backend === undefined) throw new NotFoundError('Backend', id);
    return backend;
  };

  const backend: Versioned<z.output<typeof IdParams>> = {
    schema: BackendResource,
    key: ({ id }) => `backend:${id}`,
    load: ({ id }) => backends.getRedacted(id),
  };

  /** Records which backend changed; never the values, which may be secrets. */
  const changed = (id: string, action: 'add' | 'update' | 'remove') =>
    events.emit({
      type: 'config.updated',
      actor: 'api',
      data: { file: 'backends.yaml', key: id, action },
    });

  /** Give the agents of a fixed backend turns again. */
  const resume = async (id: string): Promise<boolean> => {
    const resumed = deps.scheduler.resumeBackend(id);
    if (resumed) {
      await events.emit({
        type: 'backend.resumed',
        actor: 'api',
        data: { backend: id },
      });
    }
    return resumed;
  };

  return [
    route({
      method: 'get',
      path: '/backends',
      summary: 'Configured backends',
      tag,
      access: 'admin',
      query: PageQuery,
      response: pageOf(BackendResource),
      handler: ({ query }) =>
        paginate(backends.listRedacted(), query, b => b.id),
    }),
    route({
      method: 'post',
      path: '/backends',
      summary: 'Add a backend',
      tag,
      access: 'admin',
      body: CreateBody,
      status: 201,
      response: BackendResource,
      handler: async ({ body }) => {
        const { id, ...config } = body;
        const added = backends.add(id, config);
        await changed(id, 'add');
        return added;
      },
    }),
    route({
      method: 'get',
      path: '/backends/:id',
      summary: 'A backend',
      tag,
      access: 'admin',
      params: IdParams,
      response: BackendResource,
      version: backend,
      handler: ({ params }) => required(params.id),
    }),
    route({
      method: 'patch',
      path: '/backends/:id',
      summary: 'Change a backend',
      tag,
      access: 'admin',
      params: IdParams,
      body: PatchBody,
      response: BackendResource,
      version: backend,
      handler: async ({ params, body }) => {
        const updated = backends.update(params.id, body);
        await changed(params.id, 'update');
        await resume(params.id);
        return updated;
      },
    }),
    route({
      method: 'delete',
      path: '/backends/:id',
      summary: 'Remove a backend; refused while anything uses it',
      tag,
      access: 'admin',
      params: IdParams,
      response: Success,
      version: backend,
      handler: async ({ params }) => {
        required(params.id);
        const uses = await deps.backendUsers(params.id);
        if (uses.length > 0) {
          throw new ApiError(
            'conflict',
            `Backend ${params.id} is in use: ${uses.map(u => u.message).join('; ')}. Move them to another backend first.`,
            uses
          );
        }
        backends.remove(params.id);
        await changed(params.id, 'remove');
        return { success: true as const };
      },
    }),
    route({
      method: 'get',
      path: '/backends/:id/models',
      summary: 'The models a backend offers',
      tag,
      access: 'admin',
      params: IdParams,
      query: PageQuery,
      response: pageOf(ModelResource),
      handler: async ({ params, query }) => {
        required(params.id);
        let models;
        try {
          models = await backendService.listModels(params.id);
        } catch (error) {
          throw new UpstreamError(errorMessage(error));
        }
        return paginate(models, query, m => m.id);
      },
    }),
    route({
      method: 'post',
      path: '/backends/:id/test',
      summary: 'Check that a backend answers',
      tag,
      access: 'admin',
      params: IdParams,
      response: BackendTestResource,
      handler: ({ params }) => {
        required(params.id);
        return backendService.test(params.id);
      },
    }),
    route({
      method: 'get',
      path: '/backends/:id/credit',
      summary:
        'What credit is left at its provider, read at most every 5 minutes',
      tag,
      access: 'admin',
      params: IdParams,
      response: BackendCreditResource,
      handler: ({ params }) => reader.credit(params.id),
    }),
    route({
      method: 'post',
      path: '/backends/:id/credit',
      summary: 'Read now what credit is left at its provider',
      tag,
      access: 'admin',
      params: IdParams,
      response: BackendCreditResource,
      handler: ({ params }) => reader.credit(params.id, { again: true }),
    }),
    route({
      method: 'post',
      path: '/backends/:id/resume',
      summary: 'Resume the agents paused because a backend could not be used',
      tag,
      access: 'admin',
      params: IdParams,
      response: z.object({ resumed: z.boolean() }),
      handler: async ({ params }) => {
        required(params.id);
        return { resumed: await resume(params.id) };
      },
    }),
  ];
}

import { Route, route, Versioned } from '../route';
import { CeoModelResource } from '../schemas/resources';
import { modelChange, ModelChangeBody } from './common';
import type { ApiDeps } from './deps';

export function ceoRoutes(deps: ApiDeps): Route[] {
  const tag = 'ceo';

  const current = () => {
    const { name, backend, model } = deps.ceo.getStatus().ceo;
    return { name, backend, model };
  };

  const ceo: Versioned<Record<string, never>> = {
    schema: CeoModelResource,
    key: () => 'ceo',
    load: current,
  };

  return [
    route({
      method: 'get',
      path: '/ceo',
      summary: 'The backend and model the CEO calls',
      tag,
      access: 'admin',
      response: CeoModelResource,
      version: ceo,
      handler: current,
    }),
    route({
      method: 'patch',
      path: '/ceo',
      summary:
        'Move the CEO to another backend or model, from its next turn on; saved in ceo.yaml',
      tag,
      access: 'admin',
      body: ModelChangeBody,
      response: CeoModelResource,
      version: ceo,
      handler: async ({ body }) => {
        const change = modelChange(deps, current(), body);
        deps.moveCeo(change);
        await deps.events.emit({
          type: 'config.updated',
          actor: 'api',
          data: { file: 'ceo.yaml', action: 'update' },
        });
        return current();
      },
    }),
  ];
}

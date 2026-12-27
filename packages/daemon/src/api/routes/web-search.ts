import { z } from 'zod';
import { checkSearchKeyVariable } from '@svanschooten/ai-office-core/config/key-variables';
import {
  findSearchKey,
  SEARCH_SERVICE_IDS,
  SEARCH_SERVICES,
} from '@svanschooten/ai-office-core/config/web-search';
import {
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { Route, route } from '../route';
import { WebSearchResource } from '../schemas/resources';
import type { ApiDeps } from './deps';

const ConnectBody = z.strictObject({
  service: z.enum(SEARCH_SERVICE_IDS),
  /**
   * A key to keep in secrets.yaml, readable by the office's user alone.
   * Without it or `api_key_env`, the key it has stays, else the service's own
   * variable is used, if the daemon has it.
   */
  api_key: z.string().min(1).max(1000).optional(),
  /** Or the environment variable the daemon reads the key from. */
  api_key_env: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .optional(),
});

/** What the search that tests a key looks for. */
const TEST_QUERY = 'TypeScript handbook';

export function webSearchRoutes(deps: ApiDeps): Route[] {
  const tag = 'web-search';
  const env = process.env;

  const current = () => {
    const settings = deps.settings.settings().settings.web.search;
    const key = findSearchKey(settings, id => deps.secrets.searchKey(id), env);
    return {
      service: settings.service ?? null,
      key_source: key?.source ?? ('none' as const),
      ...(key?.env === undefined ? {} : { key_env: key.env }),
      services: SEARCH_SERVICE_IDS.map(id => {
        const { name, env: variable, keysUrl } = SEARCH_SERVICES[id];
        return {
          id,
          name,
          env: variable,
          env_set: (env[variable] ?? '') !== '',
          key_stored: deps.secrets.searchKey(id) !== undefined,
          keys_url: keysUrl,
        };
      }),
    };
  };

  return [
    route({
      method: 'get',
      path: '/web-search',
      summary:
        "The search service behind the workers' `web_search`, and those to choose from",
      tag,
      access: 'admin',
      response: WebSearchResource,
      handler: current,
    }),
    route({
      method: 'post',
      path: '/web-search/connect',
      summary:
        'Choose the search service and give its key, then test it with one search, which counts towards your plan',
      tag,
      access: 'admin',
      body: ConnectBody,
      response: z.object({
        web_search: WebSearchResource,
        test: z.object({
          ok: z.boolean(),
          /** How many results the search gave. */
          results: z.number().optional(),
          error: z.string().optional(),
        }),
      }),
      handler: async ({ body }) => {
        const { service, api_key: key, api_key_env: named } = body;
        if (key !== undefined && named !== undefined) {
          throw new ValidationError(
            'api_key',
            'give a key or an environment variable, not both'
          );
        }
        const before = deps.settings.settings().settings.web.search;
        const variable =
          named ??
          (key === undefined && before.service === service
            ? before.api_key_env
            : undefined);
        // Before looking it up: that would tell whether it is set
        checkSearchKeyVariable(
          before,
          { service, api_key_env: variable },
          deps.keyVariablesFile
        );
        const found = findSearchKey(
          { service, api_key_env: variable },
          id => key ?? deps.secrets.searchKey(id),
          env
        );
        if (
          found === undefined ||
          (named !== undefined && found.env !== named)
        ) {
          throw new ValidationError(
            named === undefined ? 'api_key' : 'api_key_env',
            named === undefined
              ? `give a key, or set ${SEARCH_SERVICES[service].env} where the daemon runs`
              : `${named} is not set where the daemon runs`
          );
        }
        if (key !== undefined) deps.secrets.setSearchKey(service, key);
        deps.settings.update({
          web: { search: { service, api_key_env: variable ?? null } },
        });
        // A key replaced by a variable has no use any more
        if (named !== undefined) deps.secrets.removeSearchKey(service);
        const test = await deps.webSearch.search(TEST_QUERY).then(
          results => ({ ok: true, results: results.length }),
          (error: unknown) => ({
            ok: false,
            error: errorMessage(error),
          })
        );
        return { web_search: current(), test };
      },
    }),
    route({
      method: 'delete',
      path: '/web-search',
      summary: 'Turn `web_search` off and remove the stored keys',
      tag,
      access: 'admin',
      response: WebSearchResource,
      handler: () => {
        deps.settings.update({ web: { search: null } });
        for (const id of SEARCH_SERVICE_IDS) deps.secrets.removeSearchKey(id);
        return current();
      },
    }),
  ];
}

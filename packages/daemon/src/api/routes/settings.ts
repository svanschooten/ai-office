import { settingsPatchSchema } from '@ai-office/core/config/settings';
import { Route, route, Versioned } from '../route';
import { SettingsResource } from '../schemas/resources';
import type { ApiDeps } from './deps';

/** A JSON merge patch of `config.yaml`: `null` removes a key. */
const SettingsPatch = settingsPatchSchema()
  .refine(patch => Object.keys(patch).length > 0, 'must change something')
  .describe(
    'The settings to change, as in config.yaml. An object merges into the setting, `null` removes it (back to its default), anything else replaces it.'
  );

export function settingsRoutes(deps: ApiDeps): Route[] {
  const tag = 'settings';

  const settings: Versioned<Record<string, never>> = {
    schema: SettingsResource,
    key: () => 'settings',
    load: () => deps.settings.settings(),
  };

  return [
    route({
      method: 'get',
      path: '/settings',
      summary:
        'The office settings in config.yaml, and which wait for a restart',
      tag,
      access: 'admin',
      response: SettingsResource,
      version: settings,
      handler: () => deps.settings.settings(),
    }),
    route({
      method: 'patch',
      path: '/settings',
      summary: 'Change settings in config.yaml; most apply at once',
      tag,
      access: 'admin',
      body: SettingsPatch,
      response: SettingsResource,
      version: settings,
      handler: ({ body }) => deps.settings.update(body),
    }),
  ];
}

import { z } from 'zod';
import { ConflictError } from '@svanschooten/ai-office-core/errors';
import { settingsPatchSchema } from '@svanschooten/ai-office-core/config/settings';
import { Route, route, Versioned } from '../route';
import { NamesResource, SettingsResource } from '../schemas/resources';
import type { ApiDeps } from './deps';

/** A JSON merge patch of `config.yaml`: `null` removes a key. */
const SettingsPatch = settingsPatchSchema()
  .refine(patch => Object.keys(patch).length > 0, 'must change something')
  .describe(
    'The settings to change, as in config.yaml. An object merges into the setting, `null` removes it (back to its default), anything else replaces it.'
  );

const Confirm = z.strictObject({
  /** Settings the user agreed to, with commas between them: those a refusal with `confirmation_required` listed. */
  confirm: z
    .string()
    .optional()
    .describe(
      'What the user agreed to of the settings that open the office further, with commas between them, such as `execution.network,web.allow_private`. Without it such a change is refused with `confirmation_required`, whose `details` say what each one does.'
    ),
});

const Names = z.strictObject({
  names: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(60)
        // On one line, and nothing that hides or reorders text
        .regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u, "has characters a name can't have")
    )
    .min(1)
    .max(1000)
    .refine(
      names => new Set(names.map(n => n.toLowerCase())).size === names.length,
      'has a name twice'
    ),
});

const nothingOnTrial = () =>
  new ConflictError('No new server settings are on trial');

export function settingsRoutes(deps: ApiDeps): Route[] {
  const { daemon } = deps;
  const tag = 'settings';

  const settings: Versioned<Record<string, never>> = {
    schema: SettingsResource,
    key: () => 'settings',
    load: () => deps.settings.settings(),
  };

  const names: Versioned<Record<string, never>> = {
    schema: NamesResource,
    key: () => 'settings/names',
    load: () => ({ names: deps.settings.names() }),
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
      query: Confirm,
      body: SettingsPatch,
      response: SettingsResource,
      version: settings,
      handler: ({ body, query }) =>
        deps.settings.update(
          body,
          query.confirm?.split(',').map(key => key.trim())
        ),
    }),
    route({
      method: 'post',
      path: '/settings/server/keep',
      summary: 'Keep the new server settings that are on trial',
      tag,
      access: 'admin',
      response: SettingsResource,
      handler: () => {
        if (daemon.keepServer === undefined) throw nothingOnTrial();
        daemon.keepServer();
        return deps.settings.settings();
      },
    }),
    route({
      method: 'post',
      path: '/settings/server/undo',
      summary:
        'Put the server settings back as they were before the trial, and restart with them now',
      tag,
      access: 'admin',
      status: 202,
      response: z.object({ message: z.string() }),
      handler: () => {
        if (daemon.undoServer === undefined) throw nothingOnTrial();
        daemon.undoServer();
        return { message: 'Restarting with the previous server settings' };
      },
    }),
    route({
      method: 'get',
      path: '/settings/names',
      summary: 'The names new workers get, in this order',
      tag,
      access: 'admin',
      response: NamesResource,
      version: names,
      handler: () => ({ names: deps.settings.names() }),
    }),
    route({
      method: 'put',
      path: '/settings/names',
      summary: 'Replace the names new workers get; workers keep theirs',
      tag,
      access: 'admin',
      body: Names,
      response: NamesResource,
      version: names,
      handler: ({ body }) => ({ names: deps.settings.setNames(body.names) }),
    }),
  ];
}

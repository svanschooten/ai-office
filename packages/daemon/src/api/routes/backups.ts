/**
 * Backups of the office (ADR-037). They hold every project's text, so a token
 * limited to some projects gets none of it.
 */
import { z } from 'zod';
import { route, type Route } from '../route';
import { BackupResource, CheckedBackupResource } from '../schemas/resources';
import type { ApiDeps } from './deps';

const tag = 'Backups';

export function backupRoutes(deps: ApiDeps): Route[] {
  return [
    route({
      method: 'get',
      path: '/backups',
      summary: 'The backups in the folder for them, newest first',
      tag,
      access: 'admin',
      response: z.object({
        /** `backups.folder` in the settings; no backups are made without. */
        folder: z.string().optional(),
        items: z.array(BackupResource),
      }),
      handler: () => deps.backups.list(),
    }),
    route({
      method: 'post',
      path: '/backups',
      summary: 'Make a backup now, and check it',
      tag,
      access: 'admin',
      status: 201,
      response: CheckedBackupResource,
      handler: () => deps.backups.make(),
    }),
    route({
      method: 'post',
      path: '/backups/check',
      summary: 'Read a backup whole, and say what is in it',
      tag,
      access: 'admin',
      body: z.strictObject({ name: z.string().min(1).max(200) }),
      response: CheckedBackupResource,
      handler: ({ body }) => deps.backups.check(body.name),
    }),
  ];
}

import { z } from 'zod';
import { readManifest } from '@svanschooten/ai-office-core/project-document';
import { listFolder, makeFolder } from '../../runtime/folders';
import { Route, route } from '../route';
import { FolderResource } from '../schemas/resources';
import { FolderPath } from './common';
import type { ApiDeps } from './deps';

const FolderQuery = z.strictObject({ path: FolderPath.optional() });

const FolderBody = z.strictObject({
  /** The new folder, in one that exists. */
  path: FolderPath.max(4096),
  /** Make it a git repository. */
  git: z.boolean().optional(),
});

/** For who can start a project; a token limited to some projects can't. */
export function folderRoutes(deps: ApiDeps): Route[] {
  const tag = 'folders';
  const list = async (folder?: string) => {
    const found = listFolder(
      folder,
      deps.workspace,
      deps.ceo.projects.listProjects()
    );
    const holds = (await readManifest(found.path))?.id;
    return holds === undefined ? found : { ...found, holds };
  };

  return [
    route({
      method: 'get',
      path: '/folders',
      summary:
        "The folders in one within the workspace roots (the first root by default), and whether a project can have it; never the office's own",
      tag,
      access: 'approve',
      query: FolderQuery,
      response: FolderResource,
      handler: ({ query }) => list(query.path),
    }),
    route({
      method: 'post',
      path: '/folders',
      summary: 'Make a folder for a project, as a git repository if asked',
      tag,
      access: 'approve',
      body: FolderBody,
      status: 201,
      response: FolderResource,
      handler: async ({ body }) =>
        list(await makeFolder(body.path, body.git === true, deps.workspace)),
    }),
  ];
}

import { z } from 'zod';
import { EDITOR_IDS } from '@svanschooten/ai-office-core/desktop';
import { UnavailableError } from '@svanschooten/ai-office-core/errors';
import type { Principal } from '@svanschooten/ai-office-core/auth';
import { PROOF_SECONDS } from '../auth/desktop-proof';
import { Route, route } from '../route';
import { DesktopResource } from '../schemas/resources';
import {
  DesktopProof,
  IdParams,
  ProjectPath,
  requireProject,
  SavePointId,
} from './common';
import type { ApiDeps } from './deps';

const Proof = DesktopProof.describe(
  "What `POST /desktop/proof` wrote in the office's home. Without it only a browser that is marked as being on the office's computer may."
);
const Editor = z
  .enum(EDITOR_IDS)
  .optional()
  .describe('Another editor than the one in the settings.');
const Opened = z.object({
  /** What it was opened in. */
  program: z.string(),
});

/** Opening files on the office's own computer (ADR-029). */
export function desktopRoutes(deps: ApiDeps): Route[] {
  const tag = 'desktop';
  const { desktop, desktopProofs } = deps;
  const rootOf = (id: string) => requireProject(deps, id).rootDirectory;
  /** A browser that is marked as being there. */
  const isHere = async ({ via, sessionId }: Principal) =>
    via === 'session' &&
    sessionId !== undefined &&
    (await deps.auth.sessions.isOnComputer(sessionId));
  const onThisComputer = async (
    principal: Principal,
    { proof }: { proof?: string | undefined }
  ) => {
    if (await isHere(principal)) return;
    desktopProofs.require(proof, principal.tokenId);
  };

  return [
    route({
      method: 'get',
      path: '/desktop',
      summary:
        "Whether files can be opened on the office's own computer, and the editors found there",
      tag,
      access: 'admin',
      response: DesktopResource,
      handler: async ({ principal }) => ({
        ...(await desktop.state()),
        here: await isHere(principal),
      }),
    }),
    route({
      method: 'post',
      path: '/desktop/proof',
      summary:
        "Write a value in `desktop-proof` in the office's home, to show once that you are on its computer",
      tag,
      access: 'admin',
      forProjects: 'unrestricted',
      status: 201,
      response: z.object({ expiresIn: z.number() }),
      handler: ({ principal }) => {
        desktopProofs.issue(principal.tokenId);
        return { expiresIn: PROOF_SECONDS };
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/files/show',
      summary:
        "Show a file, or the project's folder, in the file browser of the office's own computer",
      tag,
      access: 'admin',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: z.strictObject({
        /** The project's own folder when left out. */
        path: ProjectPath.optional(),
        proof: Proof,
      }),
      response: Opened,
      handler: async ({ params, body, principal }) => {
        const root = rootOf(params.id);
        await onThisComputer(principal, body);
        await desktop.show(root, body.path);
        return { program: 'file browser' };
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/files/edit',
      summary: "Open a file in an editor on the office's own computer",
      tag,
      access: 'admin',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: z.strictObject({
        path: ProjectPath,
        editor: Editor,
        proof: Proof,
      }),
      response: Opened,
      handler: async ({ params, body, principal }) => {
        const root = rootOf(params.id);
        await onThisComputer(principal, body);
        return { program: await desktop.edit(root, body.path, body.editor) };
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/changes/edit',
      summary:
        "Open what changed in the files, as a patch, in an editor on the office's own computer",
      tag,
      access: 'admin',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: z.strictObject({
        /** The first save point when left out. */
        from: SavePointId.optional(),
        /** The files as they are now when left out. */
        to: SavePointId.optional(),
        /** Only this file, by its path in the project. */
        file: z.string().min(1).max(4096).optional(),
        editor: Editor,
        proof: Proof,
      }),
      response: Opened,
      handler: async ({ params, body, principal }) => {
        requireProject(deps, params.id);
        await onThisComputer(principal, body);
        const { savePoints } = deps.ceo;
        if (savePoints === undefined) {
          throw new UnavailableError('This office makes no save points');
        }
        const { from, to, file, editor } = body;
        const patch = await savePoints.downloadChanges(params.id, {
          from,
          to,
          file,
        });
        return {
          program: await desktop.editText(
            patch.name,
            Buffer.from(patch.content, 'base64'),
            editor
          ),
        };
      },
    }),
  ];
}

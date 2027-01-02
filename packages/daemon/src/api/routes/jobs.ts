/**
 * Small jobs (ADR-031): projects of one worker, without a team or a plan.
 * What is done with a project (pausing, cancelling, accepting its result,
 * asking for a change) is done with a job at `/projects/:id`.
 */
import { z } from 'zod';
import { route, type Route } from '../route';
import { ProjectResource } from '../schemas/resources';
import {
  FolderPath,
  IdParams,
  requireProject,
  safeRoot,
  hearUser,
  Files,
  withFiles,
  withNote,
} from './common';
import type { ApiDeps } from './deps';
import { outside } from './grants';

const tag = 'Jobs';

const JobBudget = z.strictObject({
  tokens: z.number().int().positive().optional(),
  cost: z.number().positive().optional(),
});

const StartBody = z.strictObject({
  /** What to do. */
  description: z.string().trim().min(1),
  name: z.string().optional(),
  /** It has to be there. */
  rootDirectory: FolderPath,
  /** The position of the worker who does it; `assistant` when unset. */
  position: z.string().min(1).optional(),
  /** With `model`, or neither for the position's own. */
  backend: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  /** What it may use; `budgets.job` of the settings when unset. */
  budget: JobBudget.optional(),
  ...outside,
  /**
   * Without it, a folder that holds positions, playbooks or checks is refused
   * with `confirmation_required`, and `details` lists them.
   */
  acceptOfficeFiles: z.boolean().optional(),
  /** Leave out what the office remembers of you. */
  withoutMemory: z.boolean().optional(),
  /** Uploaded photos and files to send with it. */
  files: Files,
});

const ContinueBody = z.strictObject({
  /** An answer or a hint for its worker. */
  note: z.string().trim().min(1).optional(),
  /** What it may use on top of what it did. */
  more: JobBudget.optional(),
  files: Files,
});

export function jobRoutes(deps: ApiDeps): Route[] {
  const { jobs } = deps.ceo;
  return [
    route({
      method: 'post',
      path: '/jobs',
      summary: 'Start a small job: one worker does it, without a team or plan',
      tag,
      access: 'approve',
      body: StartBody,
      status: 201,
      response: ProjectResource,
      handler: ({ body: { files, ...body }, principal }) =>
        withFiles(deps, principal, files, attach =>
          jobs.start({
            ...body,
            rootDirectory: safeRoot(deps, body.rootDirectory),
            attach,
          })
        ),
    }),
    route({
      method: 'post',
      path: '/jobs/:id/continue',
      summary: 'Have a small job that stopped go on, with an answer or budget',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: ContinueBody,
      response: ProjectResource,
      handler: async ({ params, body, principal }) => {
        const found = requireProject(deps, params.id);
        const project = await withFiles(
          deps,
          principal,
          body.files,
          async attach =>
            jobs.goOn(params.id, {
              more: body.more,
              note: await withNote(body.note, attach, found),
            })
        );
        await hearUser(deps, principal, params.id, body.note);
        return project;
      },
    }),
    route({
      method: 'post',
      path: '/jobs/:id/to-project',
      summary: 'Make a small job that is too large a project with a team',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: ProjectResource,
      handler: ({ params }) => {
        requireProject(deps, params.id);
        return jobs.toProject(params.id);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/to-job',
      summary: 'Do a project as a small job, instead of with the proposed team',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: ProjectResource,
      handler: ({ params }) => {
        requireProject(deps, params.id);
        return jobs.fromProject(params.id);
      },
    }),
  ];
}

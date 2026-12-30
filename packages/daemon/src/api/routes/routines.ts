/**
 * Routines (ADR-032): small jobs and projects at set times. What a run makes
 * is a project like any other, at `/projects/:id`.
 */
import { z } from 'zod';
import { TEXT_RULES } from '@svanschooten/ai-office-core/text-rule';
import { ROUTINE_KINDS } from '@svanschooten/ai-office-core/routines';
import { PageQuery, pageOf, paginate } from '../pagination';
import { route, type Route } from '../route';
import {
  RoutineResource,
  RoutineRunResource,
  ScheduleResource,
  Success,
} from '../schemas/resources';
import { done, safeRoot } from './common';
import type { ApiDeps } from './deps';
import { Grants, outside } from './grants';

const tag = 'Routines';

const Params = z.strictObject({
  id: z.string().regex(/^R\d+$/i, 'is not a routine'),
});

const NO_LIMIT = 'names no limit';
const namesLimit = (budget: object) => Object.keys(budget).length > 0;
const Budget = z
  .strictObject({
    tokens: z.number().int().positive().optional(),
    cost: z.number().positive().optional(),
  })
  .refine(namesLimit, NO_LIMIT);

const Name = z.string().trim().min(1).max(200);
const Description = z.string().trim().min(1).max(100_000);
const Id = z.string().min(1).max(200);

/**
 * Without it, a folder that holds positions, playbooks or checks is refused
 * with `confirmation_required`, and `details` lists them.
 */
const acceptOfficeFiles = z.boolean().optional();

const NewBody = z.strictObject({
  name: Name,
  /** `job` has one worker do it; `project` has a team, and needs a budget. */
  kind: z.enum(ROUTINE_KINDS).default('job'),
  /** What to do, for each run the same. */
  description: Description,
  /** Where each run works; it has to be there. */
  rootDirectory: z.string().min(1),
  schedule: ScheduleResource,
  /** What one run may use; `budgets.job` for a small job without. */
  budget: Budget.optional(),
  /** Who does a small job; `assistant` when unset. */
  position: Id.optional(),
  backend: Id.optional(),
  model: Id.optional(),
  ...outside,
  acceptOfficeFiles,
});

const EditBody = z
  .strictObject({
    name: Name.optional(),
    description: Description.optional(),
    rootDirectory: z.string().min(1).optional(),
    schedule: ScheduleResource.optional(),
    /** Null for none of its own, or for one limit; one that isn't named stays. */
    budget: z
      .strictObject({
        tokens: Budget.shape.tokens.nullable(),
        cost: Budget.shape.cost.nullable(),
      })
      .refine(namesLimit, NO_LIMIT)
      .nullable()
      .optional(),
    position: Id.nullable().optional(),
    backend: Id.nullable().optional(),
    model: Id.nullable().optional(),
    /** In place of those it has; null for none. */
    connections: Grants.nullable().optional(),
    web: z.boolean().optional(),
    /** Null follows `privacy.text_rule`. */
    textRule: z.enum(TEXT_RULES).nullable().optional(),
    acceptOfficeFiles,
  })
  .refine(body => Object.keys(body).length > 0, 'names no change');

const SeenBody = z.strictObject({ acceptOfficeFiles });

export function routineRoutes(deps: ApiDeps): Route[] {
  const { routines } = deps.ceo;
  return [
    route({
      method: 'get',
      path: '/routines',
      summary: 'The routines, each with its next time and last run',
      tag,
      access: 'read',
      query: PageQuery,
      response: pageOf(RoutineResource),
      handler: async ({ query }) =>
        // R2 comes before R10
        paginate(await routines.list(), query, r => r.id.padStart(12, ' ')),
    }),
    route({
      method: 'post',
      path: '/routines',
      summary: 'Have a small job or a project done at set times',
      tag,
      access: 'approve',
      body: NewBody,
      status: 201,
      response: RoutineResource,
      handler: ({ body: { acceptOfficeFiles: accepted, ...plan } }) =>
        routines.add(
          { ...plan, rootDirectory: safeRoot(deps, plan.rootDirectory) },
          { acceptOfficeFiles: accepted }
        ),
    }),
    route({
      method: 'get',
      path: '/routines/:id',
      summary: 'A routine',
      tag,
      access: 'read',
      params: Params,
      response: RoutineResource,
      handler: ({ params }) => routines.get(params.id),
    }),
    route({
      method: 'patch',
      path: '/routines/:id',
      summary: 'Change a routine, from its next run on',
      tag,
      access: 'approve',
      params: Params,
      body: EditBody,
      response: RoutineResource,
      handler: ({ params, body: { acceptOfficeFiles: accepted, ...body } }) =>
        routines.edit(
          params.id,
          {
            ...body,
            rootDirectory:
              body.rootDirectory === undefined
                ? undefined
                : safeRoot(deps, body.rootDirectory),
          },
          { acceptOfficeFiles: accepted }
        ),
    }),
    route({
      method: 'delete',
      path: '/routines/:id',
      summary: 'Remove a routine and its history; what its runs made stays',
      tag,
      access: 'approve',
      params: Params,
      response: Success,
      handler: async ({ params }) => {
        await routines.remove(params.id);
        return done;
      },
    }),
    route({
      method: 'get',
      path: '/routines/:id/runs',
      summary: 'The runs of a routine with what they used, the newest first',
      tag,
      access: 'read',
      params: Params,
      query: PageQuery,
      response: pageOf(RoutineRunResource),
      handler: async ({ params, query }) =>
        paginate(await routines.runs(params.id), query, run =>
          String(1e9 - run.number)
        ),
    }),
    route({
      method: 'post',
      path: '/routines/:id/pause',
      summary: 'Pause a routine; a run that is at work goes on',
      tag,
      access: 'approve',
      params: Params,
      response: RoutineResource,
      handler: ({ params }) => routines.pause(params.id),
    }),
    route({
      method: 'post',
      path: '/routines/:id/resume',
      summary: 'Have a routine go on from its next time',
      tag,
      access: 'approve',
      params: Params,
      body: SeenBody,
      response: RoutineResource,
      handler: ({ params, body }) => routines.resume(params.id, body),
    }),
    route({
      method: 'post',
      path: '/routines/:id/run',
      summary: 'Start a run now, also of a routine that is paused',
      tag,
      access: 'approve',
      params: Params,
      body: SeenBody,
      status: 201,
      response: RoutineRunResource,
      handler: ({ params, body }) => routines.run(params.id, body),
    }),
  ];
}

import { z } from 'zod';
import { CHECKPOINT_KINDS } from '@svanschooten/ai-office-core/checkpoints';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import { CheckpointResource, Success } from '../schemas/resources';
import { done, IdParams, requireProject, hearUser } from './common';
import type { ApiDeps } from './deps';

const Text = z.string().min(1).max(1000);
const Amount = z.number().positive();
const Approval = z.boolean();
const TaskIds = z.array(z.string().min(1).max(20)).max(500);

export const NewCheckpointBody = z.strictObject({
  kind: z.enum(CHECKPOINT_KINDS),
  /** When it comes, in your own words; only for `own`. */
  text: Text.optional(),
  /** In US dollars; only for `cost`. */
  amount: Amount.optional(),
  /** Whether the work waits for you, as it does when left out. */
  approval: Approval.optional(),
});

const EditBody = z
  .strictObject({
    text: Text.optional(),
    amount: Amount.optional(),
    approval: Approval.optional(),
    /** The tasks that must be finished for it, in place of those it has. */
    after: TaskIds.optional(),
    /** Tasks that may go on without your answer, in place of those it has. */
    meanwhile: TaskIds.optional(),
  })
  .refine(body => Object.keys(body).length > 0, 'names no change');

/**
 * The `reachedAt` of what you looked at. When it was reached again since then,
 * the answer is refused.
 */
const ReachedAt = z.string().max(40).optional();
const AnswerBody = z.strictObject({ reachedAt: ReachedAt });

const Params = IdParams.extend({
  checkpoint: z.string().regex(/^C\d+$/i, 'is not a checkpoint'),
});

export function checkpointRoutes(deps: ApiDeps): Route[] {
  const tag = 'projects';
  const { checkpoints } = deps.ceo;
  return [
    route({
      method: 'get',
      path: '/projects/:id/checkpoints',
      summary: 'Where you want to look before the work goes on',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: PageQuery,
      response: pageOf(CheckpointResource),
      handler: async ({ params, query }) => {
        requireProject(deps, params.id);
        // C2 comes before C10
        return paginate(await checkpoints.list(params.id), query, c =>
          c.id.padStart(12, ' ')
        );
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/checkpoints',
      summary: 'Add a checkpoint',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: NewCheckpointBody,
      status: 201,
      response: CheckpointResource,
      handler: ({ params, body }) => {
        requireProject(deps, params.id);
        return checkpoints.add(params.id, body);
      },
    }),
    route({
      method: 'patch',
      path: '/projects/:id/checkpoints/:checkpoint',
      summary:
        'Change a checkpoint you have not answered, also which tasks it is for',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: Params,
      body: EditBody,
      response: CheckpointResource,
      handler: ({ params, body }) => {
        requireProject(deps, params.id);
        return checkpoints.edit(params.id, params.checkpoint, body);
      },
    }),
    route({
      method: 'delete',
      path: '/projects/:id/checkpoints/:checkpoint',
      summary: 'Drop a checkpoint: nothing waits for it any more',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: Params,
      response: Success,
      handler: async ({ params }) => {
        requireProject(deps, params.id);
        await checkpoints.drop(params.id, params.checkpoint);
        return done;
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/checkpoints/:checkpoint/approve',
      summary: 'Approve the work at a checkpoint, which then goes on',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: Params,
      response: CheckpointResource,
      body: AnswerBody,
      handler: ({ params, body }) => {
        requireProject(deps, params.id);
        return checkpoints.approve(
          params.id,
          params.checkpoint,
          body.reachedAt
        );
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/checkpoints/:checkpoint/change',
      summary: 'Ask for a change at a checkpoint, and look again after it',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: Params,
      body: z.strictObject({
        /** What to change, in your own words. */
        change: z.string().min(1).max(20_000),
        reachedAt: ReachedAt,
      }),
      response: z.object({
        checkpoint: CheckpointResource,
        /** The change on the board. */
        taskId: z.string(),
      }),
      handler: async ({ params, body, principal }) => {
        requireProject(deps, params.id);
        const asked = await checkpoints.askForChange(
          params.id,
          params.checkpoint,
          body.change,
          body.reachedAt
        );
        await hearUser(deps, principal, params.id, body.change);
        return asked;
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/checkpoints/:checkpoint/stop',
      summary: 'Pause the project at a checkpoint, and answer it later',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: Params,
      response: CheckpointResource,
      body: AnswerBody,
      handler: ({ params, body }) => {
        requireProject(deps, params.id);
        return checkpoints.stop(params.id, params.checkpoint, body.reachedAt);
      },
    }),
  ];
}

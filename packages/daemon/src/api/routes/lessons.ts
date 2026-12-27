import { z } from 'zod';
import type { Principal } from '@svanschooten/ai-office-core/auth';
import type { Lesson } from '@svanschooten/ai-office-core/config/lessons';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import type { EventDataMap } from '@svanschooten/ai-office-core/events';
import { resolveNotices } from '../../runtime/user-notices';
import type { LessonProposal } from '../../store/repositories/lesson-proposals';
import { ApiError } from '../errors';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import { LessonProposalResource, LessonResource } from '../schemas/resources';
import { IdParams, requireProject } from './common';
import type { ApiDeps } from './deps';

const ProjectQuery = z.strictObject({
  /** The project whose own lessons are meant too. */
  project: z.string().optional(),
});

const Text = z.string().min(1).max(1000);

/** A token limited to some projects needs to name one of them. */
const ofProject = ({ query }: { query: { project?: string | undefined } }) =>
  query.project;

export function lessonRoutes(deps: ApiDeps): Route[] {
  const tag = 'lessons';

  const rootOf = (project: string | undefined) =>
    project === undefined
      ? undefined
      : requireProject(deps, project).rootDirectory;

  /** The office's lessons are for every project: not a limited token's. */
  const requireLevel = (lesson: Lesson, { projects }: Principal) => {
    if (projects !== undefined && lesson.level === 'user') {
      throw new ApiError(
        'forbidden',
        "This token is limited to some projects, and the lesson is the office's"
      );
    }
  };

  const changed = (
    action: EventDataMap['lesson.changed']['action'],
    lesson: Lesson,
    was: readonly Lesson[],
    project: string | undefined
  ) =>
    deps.events.emit({
      type: 'lesson.changed',
      actor: 'api',
      projectId: lesson.level === 'project' ? project : undefined,
      data: {
        action,
        lessonId: lesson.id,
        position: lesson.position,
        text: lesson.text,
        was: was.map(l => l.text),
      },
    });

  const today = () => new Date().toISOString().slice(0, 10);

  const proposal = async (id: string) => {
    const found = await deps.lessonProposals.get(id);
    if (found === undefined) throw new NotFoundError('Lesson proposal', id);
    return found;
  };
  const ofProposal = async ({ params }: { params: { id: string } }) =>
    (await deps.lessonProposals.get(params.id))?.projectId;

  /** Take a proposal, so that only one answer to it counts. */
  const decide = async (id: string, to: 'approved' | 'rejected') => {
    if (await deps.lessonProposals.setStatus(id, 'proposed', to)) return;
    const { status } = await proposal(id);
    throw new ConflictError(`This lesson was ${status} already`);
  };

  /** The inbox names a project's proposals until none waits. */
  const decided = async (projectId: string) => {
    const left = await deps.lessonProposals.list({
      projectId,
      status: 'proposed',
    });
    if (left.length > 0) return;
    await resolveNotices(deps.messages, 'lessonProposals', projectId);
  };

  /** The lessons an approved one takes the place of. */
  const placeOf = (
    { replaces, similar }: LessonProposal,
    chosen: string[] | undefined,
    root: string
  ): Lesson[] => {
    if (chosen !== undefined) {
      return chosen.map(id => deps.lessons.get(id, root));
    }
    if (replaces === undefined) return [];
    const old = deps.lessons.list(root).find(l => l.id === replaces.id);
    if (old !== undefined) return [old];
    throw new ConflictError(
      `The lesson this one changes was edited or removed since: "${replaces.text}". Say which it takes the place of, or that it takes none${
        similar === undefined ? '' : `; it is much like ${similar.id}`
      }`
    );
  };

  return [
    route({
      method: 'get',
      path: '/lessons',
      summary: "The office's lessons, by position; `project` adds its own",
      tag,
      access: 'read',
      forProjects: ofProject,
      query: PageQuery.extend(ProjectQuery.shape),
      response: pageOf(LessonResource).extend({
        /** Most lessons a position gets, `lessons.max_per_position`. */
        maxPerPosition: z.number(),
      }),
      handler: ({ query }) => ({
        ...paginate(
          deps.lessons.list(rootOf(query.project)),
          query,
          lesson => lesson.id
        ),
        maxPerPosition: deps.lessons.maxPerPosition,
      }),
    }),
    route({
      method: 'get',
      path: '/lessons/proposals',
      summary: 'Lessons drafted from reviews that wait for you, oldest first',
      tag,
      access: 'read',
      forProjects: 'filtered',
      query: PageQuery.extend(ProjectQuery.shape),
      response: pageOf(LessonProposalResource),
      handler: async ({ query, principal }) => {
        const waiting = await deps.lessonProposals.list({
          projectId: query.project,
          status: 'proposed',
        });
        const { projects } = principal;
        return paginate(
          waiting.filter(
            p => projects === undefined || projects.includes(p.projectId)
          ),
          query,
          proposal => proposal.id
        );
      },
    }),
    route({
      method: 'post',
      path: '/lessons/proposals/:id/approve',
      summary:
        'Write a drafted lesson, with your own text if you give one; workers get it from their next task on',
      tag,
      access: 'approve',
      forProjects: ofProposal,
      params: IdParams,
      body: z.strictObject({
        /** Your text, instead of the drafted one. */
        text: Text.optional(),
        /**
         * Lessons it takes the place of, or none when empty; the one it was
         * drafted as a change of when left out.
         */
        replaces: z.array(z.string().min(1)).max(100).optional(),
        /**
         * `project` for the one it comes from, `user` for every project. Left
         * out, where the lesson is that it replaces, or else `project`: a
         * draft may be right for its own project only.
         */
        level: z.enum(['user', 'project']).optional(),
      }),
      response: LessonResource,
      status: 201,
      handler: async ({ params, body, principal }) => {
        const found = await proposal(params.id);
        const project = requireProject(deps, found.projectId);
        const root = project.rootDirectory;
        const replaced = placeOf(found, body.replaces, root);
        const level = body.level ?? replaced[0]?.level ?? 'project';
        if (level === 'user' && principal.projects !== undefined) {
          throw new ApiError(
            'forbidden',
            "This token is limited to some projects: approve the lesson for its own project, with level 'project'"
          );
        }
        await decide(found.id, 'approved');
        let change;
        try {
          change = deps.lessons.add(
            {
              position: found.position,
              text: body.text ?? found.text,
              source: `${today()}, ${found.taskId} of ${project.name ?? project.id}`,
              replaces: replaced.map(l => l.id),
            },
            level === 'project' ? root : undefined
          );
        } catch (error) {
          // Not written, so it waits again
          await deps.lessonProposals.setStatus(
            found.id,
            'approved',
            'proposed'
          );
          throw error;
        }
        const { lesson, was } = change;
        await deps.events.emit({
          type: 'lesson.approved',
          actor: 'api',
          projectId: found.projectId,
          data: {
            proposalId: found.id,
            lessonId: lesson.id,
            drafted: lesson.text === found.text ? undefined : found.text,
          },
        });
        await changed(
          was.length === 0 ? 'added' : 'replaced',
          lesson,
          was,
          found.projectId
        );
        await decided(found.projectId);
        return lesson;
      },
    }),
    route({
      method: 'post',
      path: '/lessons/proposals/:id/reject',
      summary: 'Turn a drafted lesson down; one much like it is not proposed',
      tag,
      access: 'approve',
      forProjects: ofProposal,
      params: IdParams,
      response: LessonProposalResource,
      handler: async ({ params }) => {
        const { id, projectId, position, text } = await proposal(params.id);
        await decide(id, 'rejected');
        await deps.events.emit({
          type: 'lesson.rejected',
          actor: 'api',
          projectId,
          data: { proposalId: id, position, text },
        });
        await decided(projectId);
        return proposal(id);
      },
    }),
    route({
      method: 'post',
      path: '/lessons',
      summary:
        "Add a lesson to the office's, or with `project` to that project's; it can take the place of others",
      tag,
      access: 'approve',
      forProjects: ofProject,
      query: ProjectQuery,
      body: z.strictObject({
        position: z.string().min(1).max(100),
        text: Text,
        /** Lessons it takes the place of: several make a merge. */
        replaces: z.array(z.string().min(1)).max(100).optional(),
      }),
      response: LessonResource,
      status: 201,
      handler: async ({ query, body }) => {
        const root = rootOf(query.project);
        if (deps.templates.get(body.position, root) === undefined) {
          throw new ValidationError(
            'position',
            `there is no position "${body.position}"`
          );
        }
        const { lesson, was } = deps.lessons.add(
          { ...body, source: today() },
          root
        );
        await changed(
          was.length === 0 ? 'added' : 'replaced',
          lesson,
          was,
          query.project
        );
        return lesson;
      },
    }),
    route({
      method: 'patch',
      path: '/lessons/:id',
      summary: 'Change the text of a lesson, which gives it another id',
      tag,
      access: 'approve',
      forProjects: ofProject,
      params: IdParams,
      query: ProjectQuery,
      body: z.strictObject({ text: Text }),
      response: LessonResource,
      handler: async ({ params, query, body, principal }) => {
        const root = rootOf(query.project);
        requireLevel(deps.lessons.get(params.id, root), principal);
        const { lesson, was } = deps.lessons.edit(params.id, body.text, root);
        if (was.length > 0) await changed('edited', lesson, was, query.project);
        return lesson;
      },
    }),
    route({
      method: 'delete',
      path: '/lessons/:id',
      summary: 'Remove a lesson',
      tag,
      access: 'approve',
      forProjects: ofProject,
      params: IdParams,
      query: ProjectQuery,
      response: LessonResource,
      handler: async ({ params, query, principal }) => {
        const root = rootOf(query.project);
        requireLevel(deps.lessons.get(params.id, root), principal);
        const gone = deps.lessons.remove(params.id, root);
        await changed('removed', gone, [], query.project);
        return gone;
      },
    }),
  ];
}

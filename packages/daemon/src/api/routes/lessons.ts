import { z } from 'zod';
import type { Principal } from '@ai-office/core/auth';
import type { Lesson } from '@ai-office/core/config/lessons';
import { ValidationError } from '@ai-office/core/errors';
import type { EventDataMap } from '@ai-office/core/events';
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
        const source = new Date().toISOString().slice(0, 10);
        const { lesson, was } = deps.lessons.add({ ...body, source }, root);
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

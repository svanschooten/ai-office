import { z } from 'zod';
import {
  ConflictError,
  errorMessage,
  NotFoundError,
} from '@svanschooten/ai-office-core/errors';
import { forgetFoundLinks } from '@svanschooten/ai-office-core/fs-guard';
import {
  forgetHiddenLink,
  hiddenLinks,
} from '@svanschooten/ai-office-core/hidden-links';
import {
  ParsedDocument,
  ProjectDocument,
  hasPlan,
  planVersion,
} from '@svanschooten/ai-office-core/project-document';
import { shownQuestions } from '@svanschooten/ai-office-core/project-questions';
import { TEXT_RULES } from '@svanschooten/ai-office-core/text-rule';
import { ProposalPatchSchema } from '@svanschooten/ai-office-core/team-proposal';
import type { Project, ProjectId } from '@svanschooten/ai-office-core/types';
import { ApiError } from '../errors';
import { PageQuery, byAge, pageOf, paginate } from '../pagination';
import { Route, route, Versioned } from '../route';
import { keepFiles } from '../../runtime/attached-text';
import {
  AcceptedScripts,
  AnswersResource,
  ChangeAskedResource,
  HiddenFilesResource,
  PlanResource,
  ProjectResource,
  ReportResource,
  StaffRequestResource,
  Success,
  TaskResource,
  TeamProposalResource,
  TeamResource,
} from '../schemas/resources';
import {
  FolderPath,
  BudgetBody,
  IdParams,
  done,
  requireProject,
  safeRoot,
  hearUser,
  Files,
  withFiles,
  withNote,
} from './common';
import { NewCheckpointBody } from './checkpoints';
import { outside } from './grants';
import type { ApiDeps } from './deps';
import { projectResultsRoute } from './project-results';

/**
 * Without it, a folder that holds positions, playbooks or checks is refused
 * with `confirmation_required`, and `details` lists them.
 */
const AcceptOfficeFiles = z.boolean().optional();

/** The most checkpoints its plan may propose. */
const MaxCheckpoints = z.number().int().min(0).max(20);

const SubmitBody = z.strictObject({
  description: z.string().min(1),
  name: z.string().optional(),
  rootDirectory: FolderPath,
  acceptOfficeFiles: AcceptOfficeFiles,
  /** Where you want to look; your default, `checkpoints.default`, if unset. */
  checkpoints: z.array(NewCheckpointBody).max(20).optional(),
  maxCheckpoints: MaxCheckpoints.optional(),
  ...outside,
  /** Leave out what the office remembers of you. */
  withoutMemory: z.boolean().optional(),
  /** Uploaded photos and files to send with it. */
  files: Files,
});

const ProjectPatchBody = z.strictObject({
  name: z.string().optional(),
  description: z.string().optional(),
  rootDirectory: FolderPath.optional(),
  acceptOfficeFiles: AcceptOfficeFiles,
  /** Draft lessons from its reviews; null follows `lessons.enabled`. */
  draftLessons: z.boolean().nullable().optional(),
  /** Leave out what the office remembers of you, from the next turn on. */
  withoutMemory: z.boolean().optional(),
  /** Which models may get its text; it is paused when a worker's may not. */
  textRule: z.enum(TEXT_RULES).optional(),
  /** Leave the sign-off out of commits of its work. */
  withoutSignOff: z.boolean().optional(),
  /** For its plan; null follows `checkpoints.max_proposed`. */
  maxCheckpoints: MaxCheckpoints.nullable().optional(),
});

const TeamPatchBody = z.strictObject({ status: z.string().min(1) });

const ChangeBody = z.strictObject({
  /** What to change, in your own words. */
  change: z.string().min(1).max(20_000),
  /** What it may use, on top of what the project used so far. */
  more: z
    .strictObject({
      tokens: z.number().int().positive().optional(),
      cost: z.number().positive().optional(),
    })
    .optional(),
  files: Files,
});

const ApproveBody = z.strictObject({ budget: BudgetBody.optional() });

/** The `version` of the plan the user was shown; refused if it changed. */
const PlanShown = z.string().min(1).optional();

const ApprovePlanBody = ApproveBody.extend({ plan: PlanShown });

const RejectPlanBody = z.strictObject({
  reason: z.string().trim().min(1),
  plan: PlanShown,
});

const RejectBody = z.strictObject({
  /** What to change; with it, the CEO makes a new proposal. */
  reason: z.string().trim().min(1).optional(),
});

const AnswerBody = z.strictObject({
  /** The question or ambiguity, as the project has it. */
  question: z.string().min(1),
  answer: z.string().trim().min(1),
  files: Files,
});

/** A small job has no document, but its folder may hold a project's. */
async function documentOf(
  { kind, rootDirectory }: Project,
  read: (document: ProjectDocument) => Promise<string | undefined>
): Promise<string | undefined> {
  return kind === 'job' ? undefined : read(new ProjectDocument(rootDirectory));
}

async function answersOf(project: Project) {
  const text = await documentOf(project, doc => doc.read());
  return {
    projectId: project.id,
    status: project.status,
    questions: shownQuestions(project),
    notes: new ParsedDocument(text ?? '').get('Answers') ?? '',
  };
}

type IdOnly = z.output<typeof IdParams>;

export function projectRoutes(deps: ApiDeps): Route[] {
  const { ceo } = deps;
  const tag = 'projects';

  const project: Versioned<IdOnly> = {
    schema: ProjectResource,
    key: ({ id }) => `project:${id}`,
    load: ({ id }) => ceo.projects.getProject(id),
  };
  const team: Versioned<IdOnly> = {
    schema: TeamResource,
    key: ({ id }) => `team:${id}`,
    load: ({ id }) => ceo.projects.getProjectTeam(id),
  };
  const proposal: Versioned<IdOnly> = {
    schema: TeamProposalResource,
    key: ({ id }) => `proposal:${id}`,
    load: ({ id }) => ceo.proposals.getTeamProposal(id),
  };

  const staffRequest = (id: string) =>
    deps.office.getDatabase().staffRequests.get(id);

  /** A `POST` that does one thing to an existing project. */
  const command = (
    name: string,
    summary: string,
    run: (id: ProjectId) => Promise<unknown>
  ) =>
    route({
      method: 'post',
      path: `/projects/:id/${name}`,
      summary,
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: Success,
      version: project,
      handler: async ({ params }) => {
        requireProject(deps, params.id);
        await run(params.id);
        return done;
      },
    });

  return [
    route({
      method: 'get',
      path: '/projects',
      summary: 'List projects',
      tag,
      access: 'read',
      forProjects: 'filtered',
      query: PageQuery,
      response: pageOf(ProjectResource),
      handler: ({ query, principal }) => {
        const { projects } = principal;
        const visible = ceo.projects
          .listProjects()
          .filter(p => projects === undefined || projects.includes(p.id));
        return paginate(visible, query, byAge);
      },
    }),
    projectResultsRoute(deps),
    route({
      method: 'post',
      path: '/projects',
      summary: 'Submit a new project',
      tag,
      access: 'approve',
      body: SubmitBody,
      status: 201,
      response: z.object({ projectId: z.string(), projectUrl: z.string() }),
      handler: ({ body, principal }) =>
        withFiles(deps, principal, body.files, attach =>
          ceo.projects.submitProject({
            description: body.description,
            name: body.name,
            rootDirectory: safeRoot(deps, body.rootDirectory),
            acceptOfficeFiles: body.acceptOfficeFiles,
            checkpoints: body.checkpoints,
            maxCheckpoints: body.maxCheckpoints,
            connections: body.connections,
            web: body.web,
            withoutMemory: body.withoutMemory,
            textRule: body.textRule,
            attach,
          })
        ),
    }),
    route({
      method: 'get',
      path: '/projects/:id',
      summary: 'A project',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: ProjectResource,
      version: project,
      handler: ({ params }) => requireProject(deps, params.id),
    }),
    route({
      method: 'patch',
      path: '/projects/:id',
      summary:
        "Change a project's name, description or folder (not while it is under way: pause it first), whether lessons are drafted from it, whether it gets what the office remembers of you, which models may get its text, or whether commits of its work have a sign-off",
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: ProjectPatchBody,
      response: ProjectResource,
      version: project,
      handler: async ({ params, body, principal }) => {
        const found = requireProject(deps, params.id);
        // Another folder could be another project's
        if (
          body.rootDirectory !== undefined &&
          principal.projects !== undefined
        ) {
          throw new ApiError(
            'forbidden',
            'A token limited to projects can not move one'
          );
        }
        // Fields the body leaves out are absent, not undefined
        const { acceptOfficeFiles, ...fields } = body;
        const update = { ...fields } as Partial<Project>;
        if (body.description !== undefined) {
          update.description = keepFiles(found.description, body.description);
        }
        if (body.draftLessons === null) update.draftLessons = undefined;
        if (body.maxCheckpoints === null) update.maxCheckpoints = undefined;
        if (body.rootDirectory !== undefined) {
          update.rootDirectory = safeRoot(deps, body.rootDirectory);
        }
        const updated = await ceo.projects.updateProject(params.id, update, {
          acceptOfficeFiles,
        });
        // Also what was typed before it was left out
        if (body.withoutMemory === true) await ceo.memory.tidy();
        return updated;
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/hidden',
      summary:
        'The files of a project that stay hidden from its workers because a link with a hidden name, such as .env, led to them',
      tag,
      access: 'admin',
      params: IdParams,
      response: HiddenFilesResource,
      handler: ({ params }) => {
        const { rootDirectory } = requireProject(deps, params.id);
        return { files: listed(() => hiddenLinks(rootDirectory)) };
      },
    }),
    route({
      method: 'delete',
      path: '/projects/:id/hidden',
      summary:
        'Take a file off that list, so that the workers of the project may read and change it again. Gives what stays on it',
      tag,
      access: 'admin',
      params: IdParams,
      query: z.strictObject({
        /** The file, as the list names it. */
        target: z.string().min(1),
      }),
      response: HiddenFilesResource,
      handler: ({ params, query }) => {
        const { rootDirectory } = requireProject(deps, params.id);
        const before = listed(() => hiddenLinks(rootDirectory));
        if (!before.some(({ target }) => target === query.target)) {
          throw new NotFoundError('Hidden file', query.target);
        }
        const files = forgetHiddenLink(rootDirectory, query.target);
        forgetFoundLinks();
        return { files };
      },
    }),
    route({
      method: 'delete',
      path: '/projects/:id',
      summary: 'Delete a project',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: Success,
      version: project,
      handler: async ({ params }) => {
        requireProject(deps, params.id);
        await ceo.projects.deleteProject(params.id);
        return done;
      },
    }),
    route({
      method: 'put',
      path: '/projects/:id/budget',
      summary: 'Change what a project may spend',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: BudgetBody,
      response: ProjectResource,
      version: project,
      handler: ({ params, body }) => {
        requireProject(deps, params.id);
        return ceo.projects.setProjectBudget(params.id, body);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/pause',
      summary: 'Pause a project',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: ProjectResource,
      version: project,
      handler: ({ params }) => {
        requireProject(deps, params.id);
        return ceo.projects.pauseProject(params.id);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/cancel',
      summary:
        'Call off a project for good: its workers leave, its files and history stay',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: ProjectResource,
      version: project,
      handler: ({ params }) => {
        requireProject(deps, params.id);
        return ceo.projects.cancelProject(params.id);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/archive',
      summary: 'Archive a project that has ended; it becomes read-only',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: ProjectResource,
      version: project,
      handler: ({ params }) => {
        requireProject(deps, params.id);
        return ceo.projects.archiveProject(params.id);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/accept',
      summary: 'Accept the result of a completed project',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: ProjectResource,
      version: project,
      handler: ({ params }) => {
        requireProject(deps, params.id);
        return ceo.projects.acceptProject(params.id);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/change',
      summary: 'Ask for a change in a completed project, which then goes on',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: ChangeBody,
      response: ChangeAskedResource,
      version: project,
      handler: async ({ params, body, principal }) => {
        const found = requireProject(deps, params.id);
        const { change, more } = body;
        const asked = await withFiles(
          deps,
          principal,
          body.files,
          async attach =>
            ceo.projects.askForChange(
              params.id,
              (await withNote(change, attach, found))!,
              more
            )
        );
        await hearUser(deps, principal, params.id, change);
        return asked;
      },
    }),
    command('resume', 'Resume a project', id => ceo.projects.resumeProject(id)),
    command('re-evaluate', 'Analyse a project again', id =>
      ceo.projects.reEvaluateProject(id)
    ),
    route({
      method: 'post',
      path: '/projects/:id/approve-plan',
      summary: 'Approve the execution plan, with the budget to run it on',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: ApprovePlanBody,
      response: Success,
      version: project,
      handler: async ({ params, body }) => {
        requireProject(deps, params.id);
        await ceo.projects.approveProjectPlan(
          params.id,
          body.budget,
          body.plan
        );
        return done;
      },
    }),

    route({
      method: 'get',
      path: '/projects/:id/plan',
      summary: 'The execution plan in project.md',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: PlanResource,
      handler: async ({ params }) => {
        const found = requireProject(deps, params.id);
        const text = await documentOf(found, doc => doc.readLatest());
        const plan = new ParsedDocument(text ?? '').get('Plan') ?? '';
        return {
          projectId: found.id,
          status: found.status,
          plan,
          version: planVersion(plan),
          empty: !hasPlan(plan),
        };
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/answers',
      summary:
        'What the analysis asks you or finds unclear, and the answers so far',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: AnswersResource,
      handler: ({ params }) => answersOf(requireProject(deps, params.id)),
    }),
    route({
      method: 'post',
      path: '/projects/:id/answers',
      summary:
        'Answer a question or ambiguity of the analysis, or change the answer',
      tag,
      access: 'interact',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: AnswerBody,
      response: AnswersResource,
      handler: async ({ params, body, principal }) => {
        const found = requireProject(deps, params.id);
        const answered = await withFiles(
          deps,
          principal,
          body.files,
          async attach =>
            ceo.projects.answerQuestion(
              params.id,
              body.question,
              keepFiles(
                found.answers?.[body.question],
                (await withNote(body.answer, attach, found))!
              )
            )
        );
        await hearUser(deps, principal, params.id, body.answer);
        return answersOf(answered);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/dismiss-ambiguity',
      summary: 'Leave what the analysis finds unclear to the team',
      tag,
      access: 'interact',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: z.strictObject({
        /** The ambiguity, as the project has it. */
        ambiguity: z.string().min(1),
      }),
      response: AnswersResource,
      handler: async ({ params, body }) => {
        requireProject(deps, params.id);
        return answersOf(
          await ceo.projects.dismissAmbiguity(params.id, body.ambiguity)
        );
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/reject-plan',
      summary: 'Send the plan back to be revised',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: RejectPlanBody,
      response: Success,
      version: project,
      handler: async ({ params, body, principal }) => {
        requireProject(deps, params.id);
        await ceo.projects.rejectProjectPlan(params.id, body.reason, body.plan);
        await hearUser(deps, principal, params.id, body.reason);
        return done;
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/tasks/:taskId/cancel',
      summary: 'Call off a task',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams.extend({ taskId: z.string().min(1) }),
      response: TaskResource,
      handler: ({ params }) => {
        requireProject(deps, params.id);
        return deps.tasks.cancel(params.id, params.taskId);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/checks/:checkId/accept-script',
      summary: 'Accept the script a check runs as it is now, after a change',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams.extend({ checkId: z.string().min(1) }),
      response: AcceptedScripts,
      handler: async ({ params }) => {
        requireProject(deps, params.id);
        return {
          files: await deps.tasks.acceptScripts(params.id, params.checkId),
        };
      },
    }),

    route({
      method: 'get',
      path: '/projects/:id/team',
      summary: "A project's team",
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: TeamResource,
      version: team,
      handler: ({ params }) => {
        requireProject(deps, params.id);
        const found = ceo.projects.getProjectTeam(params.id);
        if (found === undefined) throw new NotFoundError('Team', params.id);
        return found;
      },
    }),
    route({
      method: 'patch',
      path: '/projects/:id/team',
      summary: "Change a team's status",
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: TeamPatchBody,
      response: TeamResource,
      version: team,
      handler: ({ params, body }) => {
        requireProject(deps, params.id);
        return ceo.projects.updateProjectTeam(params.id, body);
      },
    }),

    route({
      method: 'get',
      path: '/projects/:id/team-proposal',
      summary: 'The team proposal, one slot per hire',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: TeamProposalResource,
      version: proposal,
      handler: ({ params }) => ceo.proposals.getTeamProposal(params.id),
    }),
    route({
      method: 'patch',
      path: '/projects/:id/team-proposal',
      summary: 'Adjust the proposal; all operations apply, or none',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: ProposalPatchSchema,
      response: TeamProposalResource,
      version: proposal,
      handler: ({ params, body, principal }) => {
        // A template grants tools: writing one needs `admin` wherever it is
        const writes = body.operations.some(
          o => 'template' in o && o.template !== undefined
        );
        const admin =
          principal.scopes.includes('admin') &&
          principal.projects === undefined;
        if (writes && !admin) {
          throw new ApiError(
            'forbidden',
            'A custom template needs a token with scope "admin"'
          );
        }
        return ceo.proposals.changeTeamProposal(params.id, body.operations, {
          dryRun: body.dry_run,
        });
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/team-proposal/approve',
      summary: 'Hire the proposed team',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: ApproveBody,
      response: Success,
      version: proposal,
      handler: async ({ params, body }) => {
        await ceo.proposals.approveTeamProposal(params.id, {
          budget: body.budget,
        });
        return done;
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/team-proposal/reject',
      summary: 'Turn the proposal down, or send it back with a reason',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: RejectBody,
      response: Success,
      version: proposal,
      handler: async ({ params, body, principal }) => {
        if (body.reason !== undefined) {
          await ceo.proposals.rejectTeamProposal(params.id, body.reason);
          await hearUser(deps, principal, params.id, body.reason);
          return done;
        }
        const teamId = requireProject(deps, params.id).teamId;
        await ceo.hiring.rejectTeam(teamId ?? `team-${params.id}`);
        return done;
      },
    }),

    route({
      method: 'get',
      path: '/projects/:id/tasks',
      summary: "The project's task board",
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: PageQuery,
      response: pageOf(TaskResource),
      handler: async ({ params, query }) => {
        requireProject(deps, params.id);
        const tasks = await deps.tasks.list(params.id);
        // T2 comes before T10
        return paginate(tasks, query, t => t.id.padStart(12, ' '));
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/messages',
      summary: 'Templated messages, with their fields',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: PageQuery.extend({ template: z.string().optional() }),
      response: pageOf(ReportResource),
      handler: async ({ params, query }) => {
        requireProject(deps, params.id);
        const found = await deps.messages.templated(params.id, query.template);
        const page = paginate(found, query, m =>
          String(m.seq).padStart(16, '0')
        );
        return {
          ...page,
          items: page.items.map(m => ({
            ...m,
            template: m.metadata?.['template'],
            fields: m.metadata?.['fields'],
          })),
        };
      },
    }),

    route({
      method: 'get',
      path: '/staff-requests',
      summary:
        'Staff requests, oldest first; `status=proposed` for the open ones',
      tag,
      access: 'read',
      forProjects: 'filtered',
      query: PageQuery.extend({
        status: StaffRequestResource.shape.status.optional(),
        project: z.string().optional(),
      }),
      response: pageOf(StaffRequestResource),
      handler: async ({ query, principal }) => {
        const { projects } = principal;
        const found = await deps.office.getDatabase().staffRequests.list({
          ...(query.status === undefined ? {} : { status: query.status }),
          ...(query.project === undefined ? {} : { projectId: query.project }),
        });
        const visible = found.filter(
          r => projects === undefined || projects.includes(r.projectId)
        );
        return paginate(visible, query, r => `${r.createdAt}|${r.id}`);
      },
    }),
    route({
      method: 'get',
      path: '/staff-requests/:id',
      summary: 'Staff proposed for a running team',
      tag,
      access: 'read',
      forProjects: async ({ params }) =>
        (await staffRequest(params.id))?.projectId,
      params: IdParams,
      response: StaffRequestResource,
      handler: async ({ params }) => {
        const found = await staffRequest(params.id);
        if (found === undefined) {
          throw new NotFoundError('Staff request', params.id);
        }
        return found;
      },
    }),
    ...(['approve', 'reject'] as const).map(decision =>
      route({
        method: 'post',
        path: `/staff-requests/:id/${decision}`,
        summary: `${decision === 'approve' ? 'Approve' : 'Reject'} staff proposed for a running team`,
        tag,
        access: 'approve',
        forProjects: async ({ params }) =>
          (await staffRequest(params.id))?.projectId,
        params: IdParams,
        response: Success,
        handler: async ({ params }) => {
          await (decision === 'approve'
            ? ceo.hiring.approveStaff(params.id)
            : ceo.hiring.rejectStaff(params.id));
          return done;
        },
      })
    ),
  ];
}

/** A list that can't be read is the user's to mend: say what is wrong. */
function listed<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new ConflictError(errorMessage(error));
  }
}

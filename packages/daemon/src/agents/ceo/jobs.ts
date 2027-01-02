/**
 * Small jobs (ADR-031): a project of one worker, without an analysis, a team
 * or a plan. Starting one is the user's approval. It ends when its worker
 * hands it in and its checks pass; when the worker can't go on, the user is
 * asked to help, or to make it a project.
 */
import { newId } from '@svanschooten/ai-office-core/ids';
import {
  AIOfficeError,
  ConflictError,
  LimitExceededError,
  NotFoundError,
  UnprocessableError,
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { JOB_TEMPLATE_ID, roleOf } from '@svanschooten/ai-office-core/roles';
import type {
  JobService,
  StartJobParams,
} from '@svanschooten/ai-office-core/services';
import {
  CLOSED_TASK_STATUSES,
  type Task,
} from '@svanschooten/ai-office-core/tasks';
import { nonEmpty, quoted } from '@svanschooten/ai-office-core/text';
import type {
  Project,
  ProjectBudget,
  ProjectId,
} from '@svanschooten/ai-office-core/types';
import type { JobSteps } from '../../runtime/task-board';
import { changeTitle } from '../../runtime/tasks/user-change';
import { notifyUser, resolveNotices } from '../../runtime/user-notices';
import { requireFolder, type CeoContext, type JobRecovery } from './context';
import type { ProjectLifecycle } from './projects';

/** Who does a job: kept, for a worker that is hired later or again. */
interface Hire {
  position: string;
  backend: string;
  model: string;
}

const hireKey = (id: ProjectId) => `job:${id}`;
/** Set while a job is made a project, with what its worker said last. */
const toProjectKey = (id: ProjectId) => `to-project:${id}`;

export class SmallJobs implements JobService, JobSteps, JobRecovery {
  constructor(
    private readonly ctx: CeoContext,
    private readonly projects: ProjectLifecycle
  ) {}

  start(params: StartJobParams): Promise<Project> {
    return this.ctx.serialize(async () => {
      this.ctx.requireRunning();
      const description = nonEmpty(params.description.trim());
      if (description === undefined) {
        throw new ValidationError('description', 'must say what to do');
      }
      const root = params.rootDirectory;
      this.projects.requireJobFolder(root, params.acceptOfficeFiles);
      const textRule =
        params.textRule ?? this.ctx.globalConfig.privacy.text_rule;
      const hire = this.hireFor({ ...params, textRule });
      await this.projects.requireOutside(root, params);
      await this.ctx.hiring.requireRoom(1);

      const now = new Date().toISOString();
      const given = nonEmpty(params.name);
      const project: Project = {
        id: newId(),
        kind: 'job',
        name: given ?? changeTitle(description),
        namedByUser: given !== undefined,
        description,
        rootDirectory: root,
        budget: params.budget,
        withoutMemory: params.withoutMemory,
        textRule,
        status: 'staffing',
        createdAt: now,
        updatedAt: now,
      };
      const { state } = this.ctx.office.getDatabase();
      await state.set(hireKey(project.id), JSON.stringify(hire));
      try {
        const note = await params.attach?.(project.id, root);
        if (note !== undefined) {
          project.description = `${description}\n\n${note}`;
        }
        await this.projects.addProject(project);
        await this.projects.giveOutside(project.id, params);
        await this.begin(project);
      } catch (error) {
        // Nothing was done yet, so nothing of it stays
        await this.projects.deleteProject(project.id).catch((again: unknown) =>
          Logger.warn(`Could not remove job ${project.id}`, {
            error: errorMessage(again),
          })
        );
        throw error;
      }
      return project;
    });
  }

  async goOn(
    id: ProjectId,
    {
      note,
      more,
    }: {
      note?: string | undefined;
      more?: Pick<ProjectBudget, 'tokens' | 'cost'> | undefined;
    }
  ): Promise<Project> {
    this.ctx.requireRunning();
    const project = this.job(id);
    if (project.status === 'completed') {
      throw new ConflictError(
        `Job ${id} is completed. To have something changed: ai-office project change "<what to change>" ${id}`
      );
    }
    if (project.status !== 'executing' && project.status !== 'paused') {
      throw new ConflictError(`Job ${id} is ${project.status}`);
    }
    requireFolder(project);
    const { budgets } = this.ctx.scheduler;
    if (more !== undefined && budgets !== undefined) {
      const raised = await budgets.raised(project, more);
      await this.projects.applyBudget(project, raised);
    }
    const over = await budgets?.over(id);
    if (over !== undefined) {
      throw new LimitExceededError(
        `Job ${id} is over its budget (${over}). Say what it may use on top of that with --tokens or --cost`
      );
    }
    const text = nonEmpty(note?.trim());
    const paused = project.status === 'paused';
    if (paused) await this.ctx.projects.resumeProject(id);
    const stopped = await this.ctx.board.goOnWithJob(id, text);
    if (!stopped && !paused && text === undefined && more === undefined) {
      throw new ConflictError(
        `Job ${id} is at work already. To tell its worker something, add it as a note`
      );
    }
    const { messages } = this.ctx.office.getDatabase();
    await resolveNotices(messages, 'jobStopped', id);
    if (stopped) await this.ctx.board.dispatch(id);
    else if (text !== undefined) await this.tellWorker(project, text);
    return project;
  }

  toProject(id: ProjectId): Promise<Project> {
    return this.ctx.serialize(async () => {
      this.ctx.requireRunning();
      const project = this.job(id);
      this.ctx.requireAwayFromOffice(project);
      this.ctx.requireCeoMayRead(project.textRule ?? 'anywhere');
      requireFolder(project);
      this.projects.requireProjectFolder(project);
      const tasks = await this.ctx.office.getDatabase().tasks.list(id);
      const note = tasks
        .filter(
          t => t.note !== undefined && t.noteBy?.startsWith('worker:') === true
        )
        .at(-1)?.note;
      const { state } = this.ctx.office.getDatabase();
      await state.set(toProjectKey(id), JSON.stringify({ note }));
      const { kind, budget } = project;
      // The job's budget is no measure for a team
      Object.assign(project, { kind: undefined, budget: undefined });
      try {
        await this.ctx.office.lifecycle.project(project, 'to_project', 'user');
      } catch (error) {
        Object.assign(project, { kind, budget });
        await state.set(toProjectKey(id), '');
        throw error;
      }
      await this.projects.becomeProject(project, note);
      await state.set(toProjectKey(id), '');
      return project;
    });
  }

  /** The CEO may say one worker can do it: not of what the user wants more of. */
  async mayPropose(id: ProjectId): Promise<boolean> {
    const { state, checkpoints } = this.ctx.office.getDatabase();
    // It was a job already, and too large for that
    if ((await state.get(hireKey(id))) !== undefined) return false;
    return (await checkpoints.list(id)).length === 0;
  }

  fromProject(id: ProjectId): Promise<Project> {
    return this.ctx.serialize(async () => {
      this.ctx.requireRunning();
      const { office } = this.ctx;
      const project = office.getProject(id);
      if (project === undefined) throw new NotFoundError('Project', id);
      if (project.kind === 'job') {
        throw new ConflictError(`${id} is a small job already`);
      }
      if (project.status !== 'proposed') {
        throw new ConflictError(
          `Project ${id} is ${project.status}: it can be done as a small job only while its team waits for your approval`
        );
      }
      this.ctx.requireAwayFromOffice(project);
      this.projects.requireFolderForJob(project);
      const { state, checkpoints } = office.getDatabase();
      if ((await checkpoints.list(id)).length > 0) {
        throw new ConflictError(
          `Project ${id} has checkpoints, which a small job can't have: its result comes to you when it is done. Drop them first: ai-office checkpoint list`
        );
      }
      const hire = this.hireFor(project);
      await this.ctx.hiring.requireRoom(1);
      const brief = await this.projects.briefOf(project);
      const team = office.getTeam(project.teamId ?? '');
      // As when the team is approved: the user may have set one with it
      const wanted =
        team && this.ctx.proposals.proposalOf(project, team).budget;
      await state.set(hireKey(id), JSON.stringify(hire));
      const { kind, description, details, budget } = project;
      // The worker gets the user's own words, not what the CEO made of them
      Object.assign(project, {
        kind: 'job',
        description: brief,
        details: undefined,
        budget:
          wanted === undefined
            ? budget
            : { ...budget, ...wanted, warned: false },
      });
      try {
        await office.lifecycle.project(project, 'to_job', 'user');
      } catch (error) {
        Object.assign(project, { kind, description, details, budget });
        throw error;
      }
      try {
        await this.begin(project);
      } catch (error) {
        // Resuming it goes on with what is left
        await office.pauseProject(id);
        throw error;
      }
      return project;
    });
  }

  /** The office stopped while a job was made a project: do what is left. */
  async finishToProject(): Promise<void> {
    const { office } = this.ctx;
    const { state } = office.getDatabase();
    for (const project of office.listProjects()) {
      const stored = (await state.get(toProjectKey(project.id))) ?? '';
      if (stored === '') continue;
      const { status, pausedFrom } = project;
      const at = status === 'paused' ? pausedFrom : status;
      try {
        // Still a job, or further on: nothing is left to do
        if (project.kind !== 'job' && at === 'analyzing') {
          const { note } = JSON.parse(stored) as { note?: string };
          await this.ctx.serialize(() =>
            this.projects.becomeProject(project, note)
          );
        }
        await state.set(toProjectKey(project.id), '');
      } catch (error) {
        Logger.error(`Could not finish making job ${project.id} a project`, {
          error: errorMessage(error),
        });
      }
    }
  }

  async done(projectId: ProjectId): Promise<void> {
    try {
      await this.ctx.oversight.completeJob(projectId);
      const { messages } = this.ctx.office.getDatabase();
      await resolveNotices(messages, 'jobStopped', projectId);
    } catch (error) {
      // Its work is in; resuming the job or a restart completes it
      Logger.error(`Could not complete job ${projectId}`, {
        error: errorMessage(error),
      });
    }
  }

  async stopped(task: Task): Promise<void> {
    const { projectId } = task;
    const project = this.ctx.office.getProject(projectId);
    if (project === undefined) return;
    await this.ask(
      project,
      'Your job needs your help',
      `The worker can't go on with "${project.name ?? projectId}".\n\n${quoted(task.note ?? 'It did not say why.')}`,
      'needs your help'
    );
  }

  /** Its worker is gone: the job waits until the user has it go on. */
  async workerLeft(projectId: ProjectId): Promise<void> {
    const project = this.ctx.office.getProject(projectId);
    if (project?.kind !== 'job' || project.status !== 'executing') return;
    await this.ctx.office.pauseProject(projectId);
    await this.ask(
      project,
      'The worker of your job left',
      `The worker of "${project.name ?? projectId}" was let go, so the job is paused. If you have it go on, another worker takes over.`,
      'has no worker any more'
    );
  }

  carryOn(project: Project): Promise<void> {
    return this.ctx.serialize(() => this.carryOnNow(project));
  }

  /** The user resumed it: that it stopped is over, unless its worker is stuck. */
  async resumed(project: Project): Promise<void> {
    const { tasks, messages } = this.ctx.office.getDatabase();
    if ((await tasks.list(project.id)).every(t => t.status !== 'blocked')) {
      await resolveNotices(messages, 'jobStopped', project.id);
    }
    await this.carryOn(project);
  }

  async carryOnNow(project: Project): Promise<void> {
    if (project.kind !== 'job') return;
    if (project.status === 'staffing') {
      await this.begin(project);
      return;
    }
    if (project.status !== 'executing') return;
    const tasks = await this.ctx.office.getDatabase().tasks.list(project.id);
    if (
      tasks.some(t => t.status === 'done') &&
      tasks.every(t => CLOSED_TASK_STATUSES.includes(t.status))
    ) {
      await this.done(project.id);
      return;
    }
    await this.giveOut(project);
  }

  /** From staffing to work: what is there already is not done again. */
  private async begin(project: Project): Promise<void> {
    const { savePoints, office } = this.ctx;
    await this.projects.leaveProposal(project);
    // Before the worker starts: what it makes is compared with it
    const saved = await savePoints?.list(project.id);
    if (saved?.length === 0) {
      await savePoints?.save(project.id, { reason: 'start' });
    }
    await this.worker(project);
    await office.lifecycle.project(project, 'start_job', 'user');
    this.ctx.updateSubscriptions();
    await this.giveOut(project);
  }

  private async giveOut(project: Project): Promise<void> {
    const worker = await this.worker(project);
    const { board } = this.ctx;
    await board.giveJob(project.id, worker, project.description);
    await board.dispatch(project.id);
  }

  /** The id of the job's worker, hired if there is none (any more). */
  private async worker(project: Project): Promise<string> {
    const database = this.ctx.office.getDatabase();
    const hired = (await database.workers.listActive()).find(
      w => w.config.current_project === project.id
    );
    if (hired !== undefined) return hired.id;
    await this.ctx.hiring.requireRoom(1);
    const kept = await database.state.get(hireKey(project.id));
    const hire =
      kept === undefined ? this.hireFor(project) : (JSON.parse(kept) as Hire);
    return this.ctx.hiring.hireForJob(project, {
      template_id: hire.position,
      backend: hire.backend,
      model: hire.model,
      reason: 'A small job',
    });
  }

  /** Who is to do it. Throws when that can't be. */
  hireFor(
    params: Pick<
      StartJobParams,
      'rootDirectory' | 'position' | 'backend' | 'model' | 'textRule'
    >
  ): Hire {
    const id = params.position ?? JOB_TEMPLATE_ID;
    const position = this.ctx.positions.find(id, params.rootDirectory)?.config;
    if (position === undefined) {
      throw new UnprocessableError(`There is no position "${id}"`);
    }
    if (roleOf(position) !== 'worker') {
      throw new UnprocessableError(
        `"${id}" manages a team: choose a position that does the work itself`
      );
    }
    // One without the other would pair a backend with a model it may not have
    if ((params.backend === undefined) !== (params.model === undefined)) {
      throw new ValidationError(
        params.backend === undefined ? 'backend' : 'model',
        "is missing: give both a backend and a model, or neither for the position's own"
      );
    }
    const rule = params.textRule ?? 'anywhere';
    const usual = this.ctx.modelFor(position, rule);
    const hire = {
      position: id,
      backend: params.backend ?? usual.backend,
      model: params.model ?? usual.model,
    };
    try {
      this.ctx.models(hire.backend, hire.model);
    } catch (error) {
      throw new UnprocessableError(errorMessage(error));
    }
    this.ctx.requireMayRead(rule, hire.backend, hire.model, 'its worker');
    return hire;
  }

  private job(id: ProjectId): Project {
    const project = this.ctx.office.getProject(id);
    if (project === undefined) throw new NotFoundError('Job', id);
    if (project.kind !== 'job') {
      throw new ConflictError(`${id} is a project, not a small job`);
    }
    return project;
  }

  private async tellWorker(project: Project, note: string): Promise<void> {
    const { messageBus, office } = this.ctx;
    const [worker] = (await office.getDatabase().workers.listActive()).filter(
      w => w.config.current_project === project.id
    );
    if (worker === undefined) {
      throw new AIOfficeError(`Job ${project.id} has no worker to tell`);
    }
    await messageBus.publish({
      id: newId(),
      from: 'user',
      to: `worker:${worker.id}`,
      intent: 'inform',
      subject: 'A note from the user about the job',
      markdown: note,
      projectId: project.id,
      metadata: { projectId: project.id },
      createdAt: new Date().toISOString(),
    });
  }

  /** Put it to the user, with the ways on. Never throws. */
  private async ask(
    { id, name }: Project,
    subject: string,
    markdown: string,
    told: string
  ): Promise<void> {
    const { messages } = this.ctx.office.getDatabase();
    await resolveNotices(messages, 'jobStopped', id);
    await notifyUser(messages, {
      notify: { kind: 'questions', text: `${name ?? id} ${told}` },
      subject,
      markdown: `${markdown}\n\nHave it go on, with an answer or a hint: \`ai-office job continue ${id} "<your answer>"\`. If it is too large for one worker, make it a project with a team: \`ai-office job to-project ${id}\`. Or call it off: \`ai-office project cancel ${id}\`.`,
      projectId: id,
      metadata: { projectId: id, jobStopped: id },
    });
  }
}

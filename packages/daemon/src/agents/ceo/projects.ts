/**
 * A project's life in the office: submitted, analysed again, its plan
 * approved, paused, resumed, cancelled, archived or deleted, and its team brought back
 * after a restart.
 */
import { checkpointOf } from '@svanschooten/ai-office-core/checkpoints';
import type { OutsideChoice } from '@svanschooten/ai-office-core/connections';
import { BoardCheckpoints } from '../../runtime/tasks/checkpoints';
import { statSync } from 'fs';
import * as path from 'path';
import { newId } from '@svanschooten/ai-office-core/ids';
import {
  ConfirmationRequiredError,
  ConflictError,
  LimitExceededError,
  NotFoundError,
  UnavailableError,
  UnprocessableError,
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  ENDED_PROJECT_STATES,
  ACTIVE_PROJECT_STATES,
  InvalidTransition,
  TEAM_PROJECT_STATES,
  TEAM_STATES,
  TeamState,
  nextProjectState,
  type ProjectState,
} from '@svanschooten/ai-office-core/lifecycle';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { trustedOfficeFiles } from '@svanschooten/ai-office-core/config/office-files';
import {
  ParsedDocument,
  ProjectDocument,
} from '@svanschooten/ai-office-core/project-document';
import { answersBrief } from '@svanschooten/ai-office-core/project-questions';
import {
  answerTo,
  askedOf,
  renderQuestions,
  tickedIn,
} from '@svanschooten/ai-office-core/project-questions';
import { isProjectManager } from '@svanschooten/ai-office-core/roles';
import type { Restored } from '@svanschooten/ai-office-core/save-points';
import { nonEmpty, quoted } from '@svanschooten/ai-office-core/text';
import { TEXT_RULE_WORDS } from '@svanschooten/ai-office-core/text-rule';
import { CLOSED_TASK_STATUSES } from '@svanschooten/ai-office-core/tasks';
import {
  PATCHABLE_TEAM_FIELDS,
  type ProjectService,
  type SubmitProjectParams,
} from '@svanschooten/ai-office-core/services';
import {
  AgentMessageType,
  MessagePriority,
  type Project,
  type ProjectBudget,
  type ProjectId,
  type TeamId,
} from '@svanschooten/ai-office-core/types';
import {
  CASE_INSENSITIVE_RISK,
  isCaseInsensitive,
} from '../../runtime/folder-case';
import { areNested, dataFolderClash } from '../../runtime/data-folder';
import {
  notifyUser,
  notifyUserOnce,
  notifyUserUnlessOpen,
  resolveNotices,
} from '../../runtime/user-notices';
import type { PendingTeam } from '../office';
import {
  CRASH_PAUSED_STATES,
  FINAL_PROJECT_STATES,
  type CeoContext,
  type ProjectSteps,
} from './context';
import { DOCUMENT_SECTIONS, type ProjectManager } from './project-manager';

export class ProjectLifecycle implements ProjectService, ProjectSteps {
  constructor(
    private readonly ctx: CeoContext,
    /** Analyses projects and carries plans through approval. */
    private readonly manager: ProjectManager
  ) {}

  /**
   * Submit a new project: register it, write its initial project.md and
   * queue the analysis.
   */
  async submitProject(
    params: SubmitProjectParams
  ): Promise<{ projectId: ProjectId; projectUrl: string }> {
    this.ctx.requireRunning();
    const checkpoints =
      params.checkpoints ??
      this.ctx.globalConfig.checkpoints.default.map(checkpointOf);
    BoardCheckpoints.check(checkpoints);
    this.requireNotNested(params.rootDirectory);
    this.requireNobodyAtWork(params.rootDirectory, undefined);
    if (params.acceptOfficeFiles !== true) {
      requireNoOfficeFiles(params.rootDirectory);
    }
    await this.requireOutside(params.rootDirectory, params);
    const textRule = params.textRule ?? this.ctx.globalConfig.privacy.text_rule;
    this.ctx.requireCeoMayRead(textRule);

    const projectId = newId();
    const now = new Date().toISOString();
    const project: Project = {
      id: projectId,
      name: params.name,
      namedByUser: nonEmpty(params.name) !== undefined,
      description: params.description,
      rootDirectory: params.rootDirectory,
      status: 'analyzing',
      maxCheckpoints: params.maxCheckpoints,
      withoutMemory: params.withoutMemory,
      textRule,
      createdAt: now,
      updatedAt: now,
    };

    await this.addProject(project);
    await this.giveOutside(projectId, params);
    for (const checkpoint of checkpoints) {
      await this.ctx.board.checkpoints.add(projectId, checkpoint);
    }
    const projectUrl = await writeInitialProjectDocument(project);
    // After the document: the folder then holds a name to ask about
    await this.warnOfFolderCase(project);

    await this.ctx.enqueue({
      id: newId(),
      type: AgentMessageType.ANALYZE_PROJECT,
      sender: 'SYSTEM',
      payload: { projectId },
      priority: MessagePriority.HIGH,
      createdAt: now,
    });

    return { projectId, projectUrl };
  }

  /** Throws when a project in this folder can't have this from outside. */
  async requireOutside(
    folder: string,
    { connections = [] }: OutsideChoice
  ): Promise<void> {
    if (connections.length === 0) return;
    if (this.ctx.connections === undefined) {
      throw new UnprocessableError('This office has no connections');
    }
    await this.ctx.connections.checkGrants(connections, folder);
  }

  /** Before anybody works on it: they would start without. */
  async giveOutside(
    id: ProjectId,
    { connections = [], web = true }: OutsideChoice
  ): Promise<void> {
    if (connections.length === 0 && web) return;
    await this.ctx.connections?.give(id, { connections, web });
  }

  /**
   * Add a project to the office
   */
  async addProject(project: Project): Promise<void> {
    await this.ctx.office.addProject(project);
    this.ctx.updateSubscriptions();
  }

  /**
   * Re-evaluate a project based on updated project.md or a new description
   * @param projectId Project ID to re-evaluate
   * @param description Optional description if project.md is missing
   * @param rejection Why the user turned the team proposal down
   */
  async reEvaluateProject(
    projectId: ProjectId,
    description?: string,
    rejection?: string
  ): Promise<void> {
    this.ctx.requireRunning();
    const { office } = this.ctx;

    const project = office.getProject(projectId);
    if (!project) {
      throw new NotFoundError('Project', projectId);
    }

    if (!ENDED_PROJECT_STATES.includes(project.status)) {
      this.ctx.requireAwayFromOffice(project);
    }

    if (project.kind === 'job') {
      throw new ConflictError(
        `${projectId} is a small job, which has no team to propose. Make it a project first: ai-office job to-project ${projectId}`
      );
    }
    this.requireFolderFree(project);
    this.ctx.requireCeoMayRead(project.textRule ?? 'anywhere');

    if (description !== undefined && description !== '') {
      project.description = description;
    }
    // A project taken up again is searchable again
    office.startProjectEngine(projectId);

    if (project.status === 'analyzing') {
      project.updatedAt = new Date().toISOString();
      await this.ctx.persistProject(projectId);
    } else {
      await office.lifecycle.project(project, 'reevaluate', 'user');
    }

    await this.ctx.enqueue({
      id: newId(),
      type: AgentMessageType.REEVALUATE_PROJECT,
      sender: 'user',
      payload: { projectId, rejection },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Approve a plan for a project
   * @param projectId Project ID to approve plan for
   * @param plan Version of the plan the user was shown
   */
  async approveProjectPlan(
    projectId: ProjectId,
    budget?: ProjectBudget,
    plan?: string
  ): Promise<void> {
    // The budget comes with the approval: set only if the plan is approved
    await this.manager.approveProjectPlan(
      projectId,
      async project => {
        if (budget !== undefined) {
          await this.setProjectBudget(project.id, budget);
        }
        // Before anyone starts: what the team makes is compared with it
        await this.ctx.savePoints?.save(project.id, { reason: 'start' });
        await this.ctx.board.checkpoints.planApproved(project.id);
      },
      plan
    );
    // Tasks planned beforehand go out now
    await this.ctx.board.dispatch(projectId);
  }

  /** Have the lead manager revise the plan the user turned down. */
  async rejectProjectPlan(
    projectId: ProjectId,
    reason: string,
    plan?: string
  ): Promise<void> {
    await this.manager.rejectProjectPlan(projectId, reason, plan);
  }

  /**
   * Change a project's budget. Limits left out stay as they are; the user is
   * warned again when the new budget runs low.
   */
  async setProjectBudget(
    projectId: ProjectId,
    budget: ProjectBudget
  ): Promise<Project> {
    const project = this.ctx.office.getProject(projectId);
    if (!project) throw new NotFoundError('Project', projectId);
    this.requireNotArchived(projectId, 'budget');
    await this.applyBudget(project, budget);
    await this.ctx.events.emit({
      type: 'project.updated',
      actor: 'user',
      projectId,
      data: { fields: ['budget'] },
    });
    return project;
  }

  async applyBudget(project: Project, budget: ProjectBudget): Promise<void> {
    project.budget = { ...project.budget, ...budget, warned: false };
    await this.ctx.persistProject(project.id);
  }

  /**
   * List all projects
   */
  listProjects(): Project[] {
    return this.ctx.office.listProjects();
  }

  /**
   * Get a project by ID
   */
  getProject(id: ProjectId): Project | undefined {
    return this.ctx.office.getProject(id);
  }

  /**
   * Update a project
   */
  async updateProject(
    id: ProjectId,
    update: Partial<Project>,
    options: { acceptOfficeFiles?: boolean | undefined } = {}
  ): Promise<Project> {
    this.requireNotArchived(id, 'update');
    const current = this.ctx.office.getProject(id);
    const before = current?.rootDirectory;
    const { office } = this.ctx;
    const folder = update.rootDirectory;
    const project =
      current === undefined || folder === undefined || folder === before
        ? await office.updateProject(id, update)
        : // After the hiring under way: a worker hired meanwhile would be
          // saved with the old folder
          await this.ctx.serialize(() => {
            this.requireAtRest(current);
            requireDirectory(folder);
            this.requireNotNested(folder, id);
            this.requireNobodyAtWork(folder, current.kind, id);
            if (options.acceptOfficeFiles !== true) {
              requireNoOfficeFiles(folder);
            }
            return office.updateProject(id, update);
          });
    this.ctx.updateSubscriptions();
    // Saved first, so that no call starts under the old rule
    if (
      update.textRule !== undefined &&
      (await this.ctx.barred(project)).length > 0
    ) {
      await this.holdForText(id);
    }
    if (project.rootDirectory !== before) {
      if (before !== undefined) {
        this.ctx.positions.release?.(before);
        this.ctx.playbooks?.release?.(before);
      }
      if (!this.ctx.reachesOffice(project)) await this.resolveOfficeNotice(id);
      await this.warnOfFolderCase(project);
    }
    return project;
  }

  /**
   * Somebody at work on it has a model that may not get its text: pause it,
   * and tell the user what to do.
   */
  async holdForText(id: ProjectId): Promise<void> {
    const { office } = this.ctx;
    if (!(await office.pauseBySystem(id, 'text_rule'))) return;
    const project = office.getProject(id)!;
    const name = project.name ?? id;
    await notifyUserUnlessOpen(
      office.getDatabase().messages,
      {
        notify: {
          kind: 'problems',
          text: `${name} is paused: a model may not get its text`,
        },
        subject: `${name} is paused: a model may not get its text`,
        markdown: `${this.whyBarred(project, await this.ctx.barred(project))}\n\nThen go on with \`ai-office project resume ${id}\`.`,
        projectId: id,
        metadata: { textRuleProject: id },
      },
      'textRuleProject'
    );
  }

  private whyBarred(
    { id, textRule = 'anywhere' }: Project,
    barred: readonly string[]
  ): string {
    return `The project's text may go to ${TEXT_RULE_WORDS[textRule]}. That leaves out ${barred.length === 0 ? 'the model of a worker' : barred.join(', ')}. Move them to another model (ai-office worker update <name>, or ai-office ceo update for the CEO), or change the rule: ai-office project text anywhere ${id}`;
  }

  /**
   * A project from before whose folder reaches the office's is paused and
   * told of: new ones are refused. For the start, before any turn runs.
   */
  async pauseAroundOffice(): Promise<void> {
    const { office } = this.ctx;
    const { messages } = office.getDatabase();
    for (const project of office.listProjects()) {
      // Archived ones have no workers and can't be run again
      if (project.status === 'archived' || !this.ctx.reachesOffice(project)) {
        // It may have reached it at an earlier start, and no more
        await this.resolveOfficeNotice(project.id);
        continue;
      }
      await office.pauseBySystem(project.id, 'office_folder');
      const name = project.name ?? project.id;
      await notifyUserUnlessOpen(
        messages,
        {
          notify: {
            kind: 'problems',
            text: `${name} can't go on: its folder reaches the office's keys`,
          },
          subject: `The folder of ${name} reaches the office's keys`,
          markdown: `${this.ctx.heldBack(project)}\n\n\`ai-office office doctor\` lists every project this applies to.`,
          projectId: project.id,
          metadata: { aroundOfficeProject: project.id },
        },
        'aroundOfficeProject'
      );
    }
  }

  /** The notice of a project that no longer reaches the office's folder. */
  private async resolveOfficeNotice(id: ProjectId): Promise<void> {
    const { messages } = this.ctx.office.getDatabase();
    await resolveNotices(messages, 'aroundOfficeProject', id);
  }

  /**
   * No project inside another: code of the outer one could change the inner
   * one's checks, or replace its folder with a link to elsewhere.
   */
  private requireNotNested(folder: string, id?: ProjectId): void {
    const other = this.ctx.office.listProjects().find(
      project =>
        project.id !== id &&
        project.status !== 'archived' &&
        project.rootDirectory !== '' &&
        // One around the office's folder, such as `~`, is held back already
        !this.ctx.reachesOffice(project) &&
        // A small job that has ended is in nobody's way
        !(
          project.kind === 'job' &&
          FINAL_PROJECT_STATES.includes(project.status)
        ) &&
        areNested(folder, project.rootDirectory)
    );
    if (other === undefined) return;
    throw new ValidationError(
      'rootDirectory',
      `${folder} and ${other.rootDirectory}, the folder of project ${other.id}, lie one inside the other, and projects can't be nested: choose another folder, or archive or delete that project first`
    );
  }

  /** Refuse a folder that isn't there. */
  requireFolder(folder: string): void {
    requireDirectory(folder);
  }

  /** Refuse one with files the office follows, unless the user accepts them. */
  requireSeen(folder: string, accepted: boolean | undefined): void {
    if (accepted !== true) requireNoOfficeFiles(folder);
  }

  /** Refuse a folder that a small job can't be done in. */
  requireJobFolder(folder: string, accepted: boolean | undefined): void {
    requireDirectory(folder);
    this.requireNotNested(folder);
    this.requireNobodyAtWork(folder, 'job');
    if (accepted !== true) requireNoOfficeFiles(folder);
  }

  /** Refuse to make a small job a project where another project is. */
  requireProjectFolder({ id, rootDirectory }: Project): void {
    this.requireNotNested(rootDirectory, id);
    const other = this.ctx.office
      .listProjects()
      .find(
        project =>
          project.id !== id &&
          project.kind !== 'job' &&
          project.status !== 'archived' &&
          overlap(rootDirectory, project.rootDirectory)
      );
    if (other === undefined) return;
    throw new ConflictError(
      `${rootDirectory} holds project ${other.id} (${other.status}), and a folder has one project. Archive or delete that one first.`
    );
  }

  /** Refuse to take up work that had ended while a job is done in its folder. */
  private requireFolderFree(project: Project): void {
    if (!FINAL_PROJECT_STATES.includes(project.status)) return;
    this.requireNobodyAtWork(project.rootDirectory, project.kind, project.id);
  }

  /** A small job shares its folder with nobody who is at work there. */
  private requireNobodyAtWork(
    folder: string,
    kind: Project['kind'],
    id?: ProjectId
  ): void {
    const other = this.atWorkIn(
      folder,
      project => project.id !== id && (kind === 'job' || project.kind === 'job')
    );
    if (other === undefined) return;
    throw new ConflictError(
      `${other.name ?? other.id} (${other.id}) is ${other.status} in ${other.rootDirectory}. Wait until it is done, or cancel it first.`
    );
  }

  /** Whether a project can be done as a small job in its folder. */
  requireFolderForJob({ id, rootDirectory }: Project): void {
    requireDirectory(rootDirectory);
    this.requireNotNested(rootDirectory, id);
    this.requireNobodyAtWork(rootDirectory, 'job', id);
  }

  /**
   * What is left of a project that goes on as a small job: the proposed team,
   * and a document that still tells of it. Can be done again.
   */
  async leaveProposal(project: Project): Promise<void> {
    const { teamId } = project;
    if (teamId === undefined) return;
    await this.disbandTeam(project);
    await this.ctx.office.deleteTeam(teamId);
    // The user may have written in it, so it stays
    await new ProjectDocument(project.rootDirectory)
      .update(doc => {
        doc.setStatus('done as a small job');
        doc.set(
          'Team Proposal',
          'One worker does this as a small job, without a team.'
        );
      })
      .catch((error: unknown) => {
        Logger.warn(`Could not update the document of job ${project.id}`, {
          error: errorMessage(error),
        });
      });
    project.teamId = undefined;
    await this.ctx.persistProject(project.id);
  }

  /**
   * What the user wants, for a worker who doesn't read the project document:
   * the description as it is there now, what else they wrote, and what they
   * answered.
   */
  async briefOf(project: Project): Promise<string> {
    const text = await new ProjectDocument(project.rootDirectory).readLatest();
    const document = new ParsedDocument(text ?? '');
    // Headings in the description are sections of the document
    const given = new ParsedDocument(`## Description\n${project.description}`);
    const byCeo = new ParsedDocument(`## Details\n${project.details ?? ''}`);
    const now = document.get('Description') ?? '';
    const edited = now !== '' && now !== given.get('Description');
    const added = document
      .sections()
      .filter(
        ({ name, key, body }) =>
          body !== '' &&
          !DOCUMENT_SECTIONS.has(key) &&
          body !== byCeo.get(name) &&
          (edited || body !== given.get(name))
      )
      .map(({ name, body }) => `## ${name}\n${body}`);
    const details = document.get('Details') ?? '';
    const answers = document.get('Answers') ?? '';
    return [
      edited ? now : project.description,
      ...added,
      // The CEO wrote these, unless the user changed them since
      details === '' || details === byCeo.get('Details')
        ? ''
        : `Details:\n${details}`,
      answersBrief(project),
      answers === '' ? '' : `The user also answered:\n${answers}`,
    ]
      .filter(part => part !== '')
      .join('\n\n');
  }

  /** A project or small job that isn't done in this folder, or around it. */
  atWorkIn(
    folder: string,
    counts: (project: Project) => boolean = () => true
  ): Project | undefined {
    return this.ctx.office
      .listProjects()
      .find(
        project =>
          counts(project) &&
          !FINAL_PROJECT_STATES.includes(project.status) &&
          !this.ctx.reachesOffice(project) &&
          overlap(folder, project.rootDirectory)
      );
  }

  /**
   * A small job goes on as a project: its worker leaves, and the CEO proposes
   * a team. `note` is what the worker said last. Can be done again, when the
   * office stopped half-way.
   */
  async becomeProject(
    project: Project,
    note: string | undefined
  ): Promise<void> {
    const { id } = project;
    this.ctx.leaving.add(id);
    try {
      await this.endWorkers(id);
      await this.ctx.board.cancelOpen(id);
      await this.closeInbox(id);
    } finally {
      this.ctx.leaving.delete(id);
    }
    await writeInitialProjectDocument(project, note);
    // As a new project has them. A job has none, so what is there was added here
    const { checkpoints } = this.ctx.board;
    const defaults = this.ctx.globalConfig.checkpoints.default;
    const added = (await checkpoints.list(id)).length;
    for (const checkpoint of defaults.slice(added).map(checkpointOf)) {
      await checkpoints.add(id, checkpoint);
    }
    if (project.status === 'analyzing' && !(await this.hasQueuedAnalysis(id))) {
      await this.reEvaluateProject(id);
    }
    this.ctx.updateSubscriptions();
  }

  /**
   * Bring a paused project's files and tasks back to a save point. `version`
   * is of what the user was shown that it does.
   */
  async restoreProject(
    id: ProjectId,
    savePoint: string,
    version: string
  ): Promise<Restored> {
    this.ctx.requireRunning();
    const { office, savePoints } = this.ctx;
    if (savePoints === undefined) {
      throw new UnavailableError('This office makes no save points');
    }
    return this.ctx.serialize(async () => {
      const project = office.getProject(id);
      if (!project) throw new NotFoundError('Project', id);
      this.ctx.requireAwayFromOffice(project);
      this.requireAtRest(project, 'before it goes back');
      if (project.status !== 'paused') {
        throw new ConflictError(
          `Project ${id} is ${project.status}: only a paused project can go back`
        );
      }
      this.ctx.restoring.add(id);
      try {
        return await savePoints.restore(id, savePoint, version);
      } finally {
        this.ctx.restoring.delete(id);
      }
    });
  }

  /** Refuse while the files of a project are going back. */
  private requireNotRestoring(id: ProjectId): void {
    if (!this.ctx.restoring.has(id)) return;
    throw new ConflictError(
      `Project ${id} is going back to a save point. Try again in a moment.`
    );
  }

  /** The files are left alone only while no worker runs a turn in them. */
  private requireAtRest(
    { id, status }: Project,
    before = 'before you move its folder'
  ): void {
    if ((ACTIVE_PROJECT_STATES as readonly string[]).includes(status)) {
      throw new ConflictError(
        `Pause the project ${before}: ai-office project pause ${id}`
      );
    }
    const busy = Array.from(this.ctx.office.getActiveWorkers().values()).some(
      w => w.getConfig().current_project === id && w.isGenerating
    );
    if (busy) {
      throw new ConflictError(
        `A worker of project ${id} is still finishing a turn. Try again in a moment.`
      );
    }
  }

  /**
   * Moving a project once left its workers in the folder they were hired in:
   * bring them to the project's. For the start, before any turn runs.
   */
  async moveStrayWorkers(): Promise<void> {
    const { office } = this.ctx;
    for (const project of office.listProjects()) {
      if (!project.rootDirectory) continue;
      const left = await office.moveFolder(project, project.rootDirectory);
      if (left.length === 0) continue;
      Logger.info(
        `Moved workers of project ${project.id} from ${left.join(', ')} to ${project.rootDirectory}`
      );
    }
  }

  /** Tell the user, once per project, of a folder the sandbox can't guard. */
  private async warnOfFolderCase(project: Project): Promise<void> {
    const { messages } = this.ctx.office.getDatabase();
    const ignoresCase = isCaseInsensitive(project.rootDirectory);
    if (ignoresCase === false) {
      await resolveNotices(messages, 'caseInsensitiveProject', project.id);
    }
    if (ignoresCase !== true) return;
    const name = project.name ?? project.id;
    await notifyUserOnce(
      messages,
      {
        notify: {
          kind: 'other',
          text: `The folder of ${name} is less protected than others`,
        },
        subject: `The folder of ${name} is case-insensitive`,
        markdown: `${project.rootDirectory} ${CASE_INSENSITIVE_RISK}.\n\n\`ai-office office doctor\` lists every project this applies to.`,
        projectId: project.id,
        metadata: { caseInsensitiveProject: project.id },
      },
      ''
    );
  }

  /**
   * Keep the user's answer to a question of the analysis, or to what it found
   * unclear, or change it.
   * Before the team is there, a new analysis or the lead's kick-off brings
   * it; after that the project manager is told.
   */
  async answerQuestion(
    id: ProjectId,
    question: string,
    answer: string
  ): Promise<Project> {
    const project = this.asking(id);
    if (!askedOf(project).some(item => item.question === question)) {
      throw new ValidationError('question', 'is not one the project asks');
    }
    const before = answerTo(project, question);
    if (before === answer) {
      // Given again: the document may have missed it
      await this.showAnswers(project);
      return project;
    }
    await this.saveAnswers(project, {
      answers: { ...project.answers, [question]: answer },
      dismissed: project.dismissed?.filter(text => text !== question),
    });
    await this.tellOfAnswer(project, question, answer, before !== undefined);
    return project;
  }

  /**
   * Leave a part the analysis found unclear to the team. It can still be
   * answered.
   */
  async dismissAmbiguity(id: ProjectId, ambiguity: string): Promise<Project> {
    const project = this.asking(id);
    const item = askedOf(project).find(i => i.question === ambiguity);
    if (item?.kind !== 'ambiguity') {
      throw new ValidationError('ambiguity', 'is not one of the project');
    }
    if (item.answer !== undefined) {
      throw new ConflictError('You have answered it already');
    }
    if (item.dismissed) {
      await this.showAnswers(project);
      return project;
    }
    await this.saveAnswers(project, {
      answers: project.answers,
      dismissed: [...(project.dismissed ?? []), ambiguity],
    });
    return project;
  }

  /** The project, whose questions can still be answered. */
  private asking(id: ProjectId): Project {
    this.ctx.requireRunning();
    const project = this.ctx.office.getProject(id);
    if (!project) throw new NotFoundError('Project', id);
    if (ENDED_PROJECT_STATES.includes(project.status)) {
      throw new ConflictError(
        `Project ${id} is ${project.status}: its questions can't be answered any more`
      );
    }
    return project;
  }

  /** Keep what the user answered or dismissed. */
  private async saveAnswers(
    project: Project,
    change: Pick<Project, 'answers' | 'dismissed'>
  ): Promise<void> {
    const { answers, dismissed } = project;
    Object.assign(project, change);
    try {
      await this.ctx.persistProject(project.id);
    } catch (error) {
      // Not kept, so giving it again is not a repeat
      Object.assign(project, { answers, dismissed });
      throw error;
    }
    await this.showAnswers(project);
    await this.ctx.events.emit({
      type: 'project.updated',
      actor: 'user',
      projectId: project.id,
      data: { fields: ['answers'] },
    });
  }

  /**
   * Show the answers in `project.md`. The database keeps them, so a document
   * that can't be written doesn't stop the project manager from being told.
   */
  private async showAnswers(project: Project): Promise<void> {
    try {
      await new ProjectDocument(project.rootDirectory).update(doc =>
        doc.set('Questions', renderQuestions(project, tickedIn(doc)))
      );
    } catch (error) {
      Logger.warn('Could not show the answers in project.md', {
        projectId: project.id,
        error: errorMessage(error),
      });
    }
  }

  /** Tell the lead manager of an answer, once it is there to be told. */
  private async tellOfAnswer(
    project: Project,
    question: string,
    answer: string,
    changed: boolean
  ): Promise<void> {
    const status =
      project.status === 'paused' ? project.pausedFrom : project.status;
    // The kick-off after staffing brings the answers
    if (
      status === undefined ||
      status === 'staffing' ||
      !TEAM_PROJECT_STATES.includes(status)
    ) {
      return;
    }
    // The user may be reading the plan, and would approve another than it read
    const next =
      status === 'awaiting_plan_approval'
        ? 'The user is deciding on your plan, so leave the Plan section and the tasks as they are now. If this calls for another plan, tell the user what would change with escalate; they can send the plan back to you. Otherwise keep it in mind for when the plan is approved.'
        : 'Change the plan or the tasks if this calls for it, and tell the workers it matters to.';
    try {
      await this.ctx.messageBus.publish({
        id: newId(),
        from: 'user',
        to: `pm:${project.id}`,
        intent: 'inform',
        subject: `${changed ? 'Changed answer' : 'Answer'}: ${question.replace(/\s+/g, ' ').slice(0, 80)}`,
        markdown: `The user ${changed ? 'changed the answer to' : 'answered'} a question about the project.\n\nQuestion: ${question}\n\nAnswer: ${answer}\n\n${next}`,
        projectId: project.id,
        metadata: { projectId: project.id },
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      // project.md shows it, which a new manager reads
      Logger.warn('Could not tell the project manager of an answer', {
        projectId: project.id,
        error: errorMessage(error),
      });
    }
  }

  /**
   * Call off a project for good, also a paused one: its turns stop, its
   * workers leave and what is open in it is closed. Its files and history
   * stay, and it can be archived. Cancelling it again finishes a cancellation
   * that was cut short, and is refused otherwise.
   */
  async cancelProject(id: ProjectId): Promise<Project> {
    this.ctx.requireRunning();
    const { office } = this.ctx;
    const project = office.getProject(id);
    if (!project) throw new NotFoundError('Project', id);
    const again = await this.isHalfCancelled(project);
    // First, so that nothing new starts in it: no turn, hire or task
    if (!again) await office.lifecycle.project(project, 'cancel', 'user');
    await this.callOff(project, again);
    return project;
  }

  /**
   * Finish cancellations that a crash or an error cut short. For the start,
   * before any turn runs.
   */
  async finishCancelled(): Promise<void> {
    for (const project of this.ctx.office.listProjects()) {
      if (!(await this.isHalfCancelled(project))) continue;
      try {
        await this.callOff(project, true);
        Logger.info(`Finished cancelling project ${project.id}`);
      } catch (error) {
        Logger.error(`Could not finish cancelling project ${project.id}`, {
          error: errorMessage(error),
        });
      }
    }
  }

  /**
   * Whether a cancelled project still has things open, and nothing is
   * closing them now. Its team is disbanded last, so that tells; a small job
   * has none, so there its worker and its task do.
   */
  private async isHalfCancelled({
    id,
    kind,
    status,
    teamId,
  }: Project): Promise<boolean> {
    if (status !== 'cancelled' || this.ctx.leaving.has(id)) return false;
    if (kind === 'job') {
      const { workers, tasks } = this.ctx.office.getDatabase();
      return (
        (await workers.listActive()).some(
          w => w.config.current_project === id
        ) ||
        (await tasks.list(id)).some(
          t => !CLOSED_TASK_STATUSES.includes(t.status)
        )
      );
    }
    if (teamId === undefined) return false;
    const team = this.ctx.office.getTeam(teamId);
    return team !== undefined && team.status !== 'disbanded';
  }

  /** Close what is open in a cancelled project, `again` after a failure. */
  private async callOff(project: Project, again: boolean): Promise<void> {
    const { office } = this.ctx;
    const { id } = project;
    this.ctx.leaving.add(id);
    try {
      // After a team that is being hired: those hired meanwhile leave too
      await this.ctx.serialize(async () => {
        await this.endWorkers(id, again);
        await this.ctx.board.cancelOpen(id);
        await this.closeRequests(id);
        await this.closeInbox(id);
        // Last: until then the cancellation can be finished later
        await this.disbandTeam(project);
      });
    } finally {
      this.ctx.leaving.delete(id);
    }
    if (this.ctx.currentProjectId === id) this.ctx.currentProjectId = null;
    await this.ctx.events.emit({
      type: 'project.cancelled',
      actor: 'user',
      projectId: id,
      data: {},
    });
    await this.ctx.showStatus(project);
    await office.stopProjectEngine(id);
    this.ctx.updateSubscriptions();
  }

  /** Turn down the staff still proposed for a project. */
  private async closeRequests(id: ProjectId): Promise<void> {
    const { staffRequests } = this.ctx.office.getDatabase();
    for (const request of await this.ctx.oversight.openRequests(id)) {
      await staffRequests.setStatus(request.id, 'proposed', 'rejected');
    }
  }

  /**
   * Nobody is left to read the answer to a question of the project, and its
   * notices ask for what can't be done any more, such as to resume it.
   */
  private async closeInbox(id: ProjectId): Promise<void> {
    const database = this.ctx.office.getDatabase();
    for (const message of await database.getInbox()) {
      if (message.projectId !== id) continue;
      if (
        message.status === 'awaiting_user' ||
        message.intent === 'escalation'
      ) {
        await database.messages.setStatus(message.id, 'cancelled', [
          'awaiting_user',
          'pending',
        ]);
      } else if (
        message.intent === 'notification' &&
        // Holds until the project is moved, archived or deleted
        message.metadata?.['aroundOfficeProject'] === undefined
      ) {
        await database.messages.setStatus(message.id, 'completed', ['pending']);
      }
    }
  }

  private async disbandTeam({ teamId }: Project): Promise<void> {
    if (teamId === undefined) return;
    const team = this.ctx.office.getTeam(teamId);
    if (team === undefined || team.status === 'disbanded') return;
    await this.ctx.office.lifecycle.team(teamId, team, 'disband', 'user');
  }

  /**
   * Archive a project that has ended: its workers are terminated, its
   * history is kept and it becomes read-only.
   */
  async archiveProject(id: ProjectId): Promise<Project> {
    this.ctx.requireRunning();
    const { office } = this.ctx;
    const project = office.getProject(id);
    if (!project) throw new NotFoundError('Project', id);
    // Refused before anything is touched
    nextProjectState(project.status, 'archive');
    if (await this.isHalfCancelled(project)) await this.callOff(project, true);

    await this.endWorkers(id);
    await this.closeRequests(id);
    await this.disbandTeam(project);
    await office.lifecycle.project(project, 'archive', 'user');
    await this.ctx.events.emit({
      type: 'project.archived',
      actor: 'user',
      projectId: id,
      data: {},
    });
    await this.ctx.showStatus(project);
    await office.stopProjectEngine(id);
    await this.resolveOfficeNotice(id);
    this.ctx.positions.release?.(project.rootDirectory);
    this.ctx.playbooks?.release?.(project.rootDirectory);
    this.ctx.updateSubscriptions();
    return project;
  }

  /** The user is content: only noted, as the project was complete already. */
  async acceptProject(id: ProjectId): Promise<Project> {
    this.ctx.requireRunning();
    const project = this.completed(id, 'accept its result');
    if (project.acceptedAt !== undefined) return project;
    project.acceptedAt = new Date().toISOString();
    await this.ctx.persistProject(id);
    await this.closeCompletedNotice(id);
    await this.ctx.events.emit({
      type: 'project.accepted',
      actor: 'user',
      projectId: id,
      data: {},
    });
    return project;
  }

  /**
   * Have a completed project go on with a change: it is put on the board, and
   * the team, which rests, comes back with what it remembers.
   */
  async askForChange(
    id: ProjectId,
    change: string,
    more?: Pick<ProjectBudget, 'tokens' | 'cost'>
  ): Promise<{ project: Project; taskId: string }> {
    this.ctx.requireRunning();
    const text = nonEmpty(change.trim());
    if (text === undefined) {
      throw new ValidationError('change', 'must say what to change');
    }
    return this.ctx.serialize(async () => {
      const { office, board, events, scheduler } = this.ctx;
      const project = this.completed(id, 'ask for a change');
      this.ctx.requireAwayFromOffice(project);
      if (!isDirectory(project.rootDirectory)) {
        throw new ConflictError(
          `The folder of project ${id}, ${project.rootDirectory}, is not there or can't be opened. Put it back, or say where it is now: ai-office project move <folder> ${id}`
        );
      }
      this.requireFolderFree(project);
      await this.ctx.hiring.requireRoomFor(id);
      const owner =
        project.kind === 'job' ? await this.jobWorker(id) : undefined;
      const { budget, acceptedAt } = project;
      let taskId: string;
      try {
        if (more !== undefined && scheduler.budgets !== undefined) {
          project.budget = await scheduler.budgets.raised(project, more);
        }
        const over = await scheduler.budgets?.over(id);
        if (over !== undefined) {
          throw new LimitExceededError(
            `Project ${id} is over its budget (${over}). Say what the change may use on top of that with --tokens or --cost; for the limit of a worker, raise it with: ai-office project budget --worker-tokens <number>`
          );
        }
        project.acceptedAt = undefined;
        const task = await board.askForChange(
          id,
          text,
          async () => {
            await office.lifecycle.project(project, 'change', 'user');
          },
          owner
        );
        taskId = task.id;
      } catch (error) {
        if (project.status === 'completed') {
          Object.assign(project, { budget, acceptedAt });
        }
        throw error;
      }
      await this.closeCompletedNotice(id);
      await events.emit({
        type: 'project.change_requested',
        actor: 'user',
        projectId: id,
        data: { taskId },
      });
      office.startProjectEngine(id);
      // They find the message about the change when they are back
      await this.restoreWorkers(project);
      await this.ctx.jobs.carryOnNow(project);
      try {
        await this.requireManager(project);
      } catch (error) {
        // It waits for a new manager, which the user is asked about
        if ((project.status as ProjectState) !== 'paused') throw error;
      }
      // The team goes on without it, so it comes last and may fail
      await this.ctx.showStatus(project).catch((error: unknown) => {
        Logger.warn(`Could not write the document of project ${id}`, {
          error: errorMessage(error),
        });
      });
      this.ctx.updateSubscriptions();
      return { project, taskId };
    });
  }

  /** The one worker of a small job, unless it was let go. */
  private async jobWorker(id: ProjectId): Promise<string | undefined> {
    const { workers } = this.ctx.office.getDatabase();
    return (await workers.listActive()).find(
      w => w.config.current_project === id
    )?.id;
  }

  /** A worker went to rest: not while its project goes on again. */
  async wakeTeam(id: ProjectId): Promise<void> {
    await this.ctx
      .serialize(async () => {
        const project = this.ctx.office.getProject(id);
        if (project === undefined || this.ctx.isStopping) return;
        if (!TEAM_PROJECT_STATES.includes(project.status)) return;
        await this.restoreWorkers(project);
      })
      .catch((error: unknown) => {
        Logger.error(`Could not bring back the team of project ${id}`, {
          error: errorMessage(error),
        });
      });
  }

  private completed(id: ProjectId, to: string): Project {
    const project = this.ctx.office.getProject(id);
    if (!project) throw new NotFoundError('Project', id);
    if (project.status !== 'completed') {
      throw new ConflictError(
        `Project ${id} is ${project.status}: you can ${to} once it is completed`
      );
    }
    return project;
  }

  private async closeCompletedNotice(id: ProjectId): Promise<void> {
    const { messages } = this.ctx.office.getDatabase();
    await resolveNotices(messages, 'completed', id);
  }

  /**
   * Pause a project
   */
  async pauseProject(id: ProjectId): Promise<Project> {
    const project = await this.ctx.office.pauseProject(id);
    this.ctx.updateSubscriptions();
    return project;
  }

  /**
   * Delete a project
   */
  async deleteProject(id: ProjectId): Promise<void> {
    this.requireNotRestoring(id);
    const root = this.ctx.office.getProject(id)?.rootDirectory;
    if (root !== undefined) {
      this.ctx.positions.release?.(root);
      this.ctx.playbooks?.release?.(root);
    }
    this.ctx.unsubscribeProject(id);
    this.ctx.leaving.add(id);
    try {
      await this.endWorkers(id);
      // Also removes the project's analysis and team proposals
      await this.ctx.office.deleteProject(id);
      await this.resolveOfficeNotice(id);
      await this.ctx.savePoints?.forget(id);
    } finally {
      this.ctx.leaving.delete(id);
    }
  }

  /**
   * Terminate a project's workers, running or not; `again` when an earlier
   * try failed.
   */
  private async endWorkers(id: ProjectId, again = false): Promise<void> {
    const { office } = this.ctx;
    const { workers } = office.getDatabase();
    for (const record of await workers.listActive()) {
      if (record.config.current_project !== id) continue;
      const active = office.getActiveWorkers().get(record.id);
      if (active !== undefined) await active.terminate();
      // One that failed part way does nothing when it is terminated again
      const left =
        active === undefined ||
        (again && (await workers.get(record.id))?.status !== 'terminated');
      if (left) {
        await office.lifecycle.worker(record.id, 'terminate', 'user');
        office.removeWorker(record.id);
      }
    }
  }

  /** Workers of projects that were deleted while their workers stayed. */
  async endOrphans(): Promise<void> {
    const { office } = this.ctx;
    for (const record of await office.getDatabase().workers.listActive()) {
      const project = record.config.current_project;
      if (project === undefined || office.getProject(project)) continue;
      await office.lifecycle.worker(record.id, 'terminate', 'system');
      Logger.info(`Ended worker ${record.id}: its project was deleted`);
    }
  }

  /**
   * Resume a paused or interrupted project
   * @param projectId Project ID to resume
   */
  async resumeProject(projectId: ProjectId): Promise<void> {
    this.ctx.requireRunning();
    const { office, oversight } = this.ctx;

    const project = office.getProject(projectId);
    if (!project) {
      throw new NotFoundError('Project', projectId);
    }
    this.requireNotRestoring(projectId);

    if (!ENDED_PROJECT_STATES.includes(project.status)) {
      this.ctx.requireAwayFromOffice(project);
    }

    office.startProjectEngine(projectId);
    Logger.info(
      `Resuming project ${projectId} (current status: ${project.status})`,
      {
        projectId,
      }
    );
    if (
      project.status === 'paused' &&
      (await oversight.openRequests(projectId)).some(
        r => r.replaces !== undefined
      )
    ) {
      throw new LimitExceededError(
        `Project ${projectId} waits for a new project manager. Approve the replacement first (see ai-office inbox list).`
      );
    }
    if (project.status === 'paused') {
      const over = await this.ctx.scheduler.budgets?.over(projectId);
      if (over !== undefined) {
        throw new LimitExceededError(
          `Project ${projectId} is over its budget (${over}). Raise it first: ai-office project budget ${projectId}`
        );
      }
    }
    if (!ENDED_PROJECT_STATES.includes(project.status)) {
      const barred = await this.ctx.barred(project);
      if (barred.length > 0) {
        throw new UnprocessableError(this.whyBarred(project, barred));
      }
      const { messages } = office.getDatabase();
      await resolveNotices(messages, 'textRuleProject', projectId);
    }
    await this.ctx.events.emit({
      type: 'project.resumed',
      actor: 'user',
      projectId,
      data: {},
    });

    // A paused project goes back to the state it was paused from
    if (project.status === 'paused') {
      await office.lifecycle.project(project, 'resume', 'user');
      this.ctx.updateSubscriptions();
    } else if (ENDED_PROJECT_STATES.includes(project.status)) {
      // Ended projects cannot resume (an invalid transition, so a 409)
      nextProjectState(project.status, 'resume');
    }

    // Workers exist from staffing on: bring back the ones that were running
    if (TEAM_PROJECT_STATES.includes(project.status)) {
      await this.restoreWorkers(project);
    }

    await this.requireManager(project);
    if (project.kind === 'job') await this.ctx.jobs.resumed(project);
    else if (project.status === 'executing') {
      await this.ctx.board.dispatch(projectId);
      await this.ctx.checkpoints.complete(projectId);
    }
    if (project.status === 'staffing') {
      await this.ctx.hiring.resumeStaffing(project);
    }
    if (project.status === 'planning') {
      await this.ctx.hiring.ensurePlanning(project);
    }

    /**
     * Only a project that is still being analysed, or failed, is analysed
     * again; one that has moved on continues where it was.
     */
    if (
      project.status === 'failed' ||
      (project.status === 'analyzing' &&
        !(await this.hasQueuedAnalysis(projectId)))
    ) {
      const hasDocument = await new ProjectDocument(
        project.rootDirectory
      ).exists();
      await this.reEvaluateProject(
        projectId,
        hasDocument ? undefined : project.description
      );
    }

    await this.ctx.persistProject(projectId);
    Logger.info(`Project ${projectId} resumption process initiated`);
  }

  /**
   * Get the team for a project
   */
  getProjectTeam(projectId: ProjectId): PendingTeam | undefined {
    const teamId = nonEmpty(this.ctx.office.getProject(projectId)?.teamId);
    return teamId === undefined ? undefined : this.ctx.office.getTeam(teamId);
  }

  /**
   * Update the team for a project. Only the fields in
   * `PATCHABLE_TEAM_FIELDS` can change; anything else is rejected.
   */
  async updateProjectTeam(
    projectId: ProjectId,
    update: Record<string, unknown>
  ): Promise<PendingTeam> {
    const project = this.ctx.office.getProject(projectId);
    const team = this.getProjectTeam(projectId);
    if (!team || project?.teamId === undefined) {
      throw new NotFoundError('Team', projectId);
    }
    for (const [field, value] of Object.entries(update)) {
      if (!(PATCHABLE_TEAM_FIELDS as readonly string[]).includes(field)) {
        throw new ValidationError(field, 'cannot be changed');
      }
      if (typeof value !== 'string' || value === '') {
        throw new ValidationError(field, 'must be a non-empty string');
      }
    }
    const status = update.status;
    if (typeof status === 'string') {
      if (!(TEAM_STATES as readonly string[]).includes(status)) {
        throw new ValidationError(
          'status',
          `must be one of ${TEAM_STATES.join(', ')}`
        );
      }
      await this.changeTeamState(
        projectId,
        project.teamId,
        team,
        status as TeamState
      );
    }
    await this.ctx.events.emit({
      type: 'team.updated',
      actor: 'user',
      projectId,
      data: { teamId: project.teamId, fields: Object.keys(update).sort() },
    });
    return this.ctx.office.getTeam(project.teamId) ?? team;
  }

  /**
   * The office did not stop cleanly: projects that were at work are paused,
   * and wait for the user to look and resume them.
   */
  async pauseAfterCrash(): Promise<void> {
    const { office } = this.ctx;
    for (const project of office.listProjects()) {
      if (!CRASH_PAUSED_STATES.includes(project.status)) continue;
      const was = project.status;
      await office.pauseBySystem(project.id, 'recovered_after_crash');
      await notifyUser(office.getDatabase().messages, {
        notify: {
          kind: 'problems',
          text: `${project.name ?? project.id} was paused after a crash`,
        },
        subject: 'Project paused after a crash',
        markdown: `The office stopped unexpectedly while project '${project.name ?? project.id}' was ${was}. Check its files, then run \`ai-office project resume ${project.id}\` to carry on, or \`ai-office project resume --all\` for all projects that this paused.`,
        projectId: project.id,
        metadata: { projectId: project.id },
      });
    }
  }

  /** Rebuild the workers of the projects that are at work. */
  async restoreTeams(): Promise<void> {
    // Those of paused projects too, which come back later
    const hired = await this.ctx.office.getDatabase().workers.listActive();
    this.ctx.nameAllocator.reserve(hired.map(w => w.config.name));
    for (const project of this.ctx.office.listProjects()) {
      if (!TEAM_PROJECT_STATES.includes(project.status)) continue;
      try {
        await this.restoreWorkers(project);
        await this.requireManager(project);
        await this.ctx.jobs.carryOn(project);
        await this.ctx.board.noteWaiting(project.id);
        await this.ctx.checkpoints.complete(project.id);
      } catch (error) {
        Logger.error(`Could not restore the team of project ${project.id}`, {
          error: errorMessage(error),
        });
      }
    }
  }

  /** Bring back a project's workers that aren't running. */
  private async restoreWorkers(project: Project): Promise<void> {
    const { office } = this.ctx;
    const teamId = project.teamId ?? `team-${project.id}`;
    const workers = await this.ctx.spawner.recoverWorkers(
      this.ctx.positions,
      ({ id, config }) =>
        !office.getActiveWorkers().has(id) &&
        (config.current_project === project.id || config.team === teamId)
    );
    if (workers.length === 0) return;
    Logger.info(
      `Recovered ${workers.length} workers for project ${project.id}`
    );
    for (const worker of workers) {
      office.addWorker(worker.getConfig().id, worker);
    }
    this.ctx.managedTeams.add(teamId);
  }

  /**
   * A staffed project can't go on without a project manager: one that lost
   * all of them (a rejected replacement, say) gets a new proposal.
   */
  private async requireManager(project: Project): Promise<void> {
    if (!TEAM_PROJECT_STATES.includes(project.status)) return;
    const workers = this.ctx.office.getDatabase().workers;
    const members = (await workers.listActive()).filter(
      w => w.config.current_project === project.id
    );
    if (members.some(w => isProjectManager(w.config))) return;
    const lost = (await workers.list()).filter(
      w => w.config.current_project === project.id && isProjectManager(w.config)
    );
    // The latest one: earlier managers were replaced already
    lost.reverse();
    const last = lost.find(w => w.config.lead !== false) ?? lost[0];
    if (last === undefined) return;
    await this.ctx.managerLost(last.id, 'the team has no project manager');
    throw new LimitExceededError(
      `Project ${project.id} has no project manager. Approve the proposed replacement (see ai-office inbox list).`
    );
  }

  private async hasQueuedAnalysis(projectId: ProjectId): Promise<boolean> {
    return (await this.ctx.office.getDatabase().getMessages()).some(
      m =>
        (m.type === AgentMessageType.ANALYZE_PROJECT ||
          m.type === AgentMessageType.REEVALUATE_PROJECT) &&
        (m.payload as { projectId?: string }).projectId === projectId
    );
  }

  /** An archived project is history: it can be read and deleted only. */
  private requireNotArchived(id: ProjectId, operation: string): void {
    if (this.ctx.office.getProject(id)?.status === 'archived') {
      throw new InvalidTransition('project', 'archived', operation);
    }
  }

  /**
   * A status a user asks for goes through the operation that leads there:
   * `approved` approves (and staffs) the team, `disbanded` rejects a proposal
   * or disbands the team of a project that has ended. A team becomes
   * `active` only when the CEO has staffed it.
   */
  private async changeTeamState(
    projectId: ProjectId,
    teamId: TeamId,
    team: PendingTeam,
    to: TeamState
  ): Promise<void> {
    if (to === 'approved' && team.status === 'proposed') {
      await this.ctx.hiring.approveTeam(teamId);
      return;
    }
    if (to === 'disbanded' && team.status === 'proposed') {
      await this.ctx.hiring.rejectTeam(teamId);
      return;
    }
    const project = this.ctx.office.getProject(projectId);
    if (
      to === 'disbanded' &&
      project !== undefined &&
      FINAL_PROJECT_STATES.includes(project.status)
    ) {
      await this.ctx.office.lifecycle.team(teamId, team, 'disband', 'user');
      return;
    }
    throw new InvalidTransition(
      'team',
      team.status,
      project !== undefined && to === 'disbanded'
        ? `disband (project is ${project.status})`
        : `move to ${to}:`
    );
  }
}

/** Whether two project folders are one, or lie one inside the other. */
function overlap(a: string, b: string): boolean {
  return a !== '' && b !== '' && dataFolderClash(a, [b]) !== undefined;
}

function isDirectory(folder: string): boolean {
  try {
    return statSync(folder).isDirectory();
  } catch {
    // Not there, or not to be looked at
    return false;
  }
}

/** A project moves only to a folder that is there: the office makes none. */
function requireDirectory(folder: string): void {
  if (!isDirectory(folder)) {
    throw new ValidationError(
      'rootDirectory',
      `${folder} is not a folder the office can open: move or copy the project's folder there first`
    );
  }
}

/** More are only counted. */
const MAX_LISTED_FILES = 50;

/**
 * What the folder holds counts once it is a project's: templates grant tools
 * and the network. A worker of another project may have written it, or it came
 * with a repository, so the user is to see it first.
 */
function requireNoOfficeFiles(folder: string): void {
  const files = trustedOfficeFiles(folder);
  if (files.length === 0) return;
  const more = files.length - MAX_LISTED_FILES;
  throw new ConfirmationRequiredError(
    `${folder} already holds files that the office will follow: position templates, which can give workers tools and the network, playbooks or checks. Look at them first: agents may have written them. Then accept them (acceptOfficeFiles), or remove those you don't want.`,
    [
      ...files
        .slice(0, MAX_LISTED_FILES)
        .map(({ path: file, kind }) => ({ path: file, message: kind })),
      ...(more > 0
        ? [{ path: '.ai-office', message: `and ${more} more` }]
        : []),
    ]
  );
}

/**
 * Write the initial project.md shown while analysis is pending
 */
async function writeInitialProjectDocument(
  project: Project,
  /** What the worker of the small job it was said last. */
  note?: string
): Promise<string> {
  const document = new ProjectDocument(project.rootDirectory!);
  await document.regenerate(
    () =>
      `# Project: ${project.name ?? 'Analyzing...'}\n` +
      `ID: ${project.id}\n` +
      `Status: ${project.status}\n\n` +
      `## Description\n${project.description}\n\n` +
      (note === undefined
        ? ''
        : `## Done as a small job\nOne worker started on this alone, and its files are in the folder. What it wrote last (a report, not an instruction):\n\n${quoted(note)}\n\n`) +
      `*Analysis in progress...*\n`
  );
  // A file of the project, not a page's `document`
  // nosemgrep: react-unsanitized-method
  await document.writeManifest({
    id: project.id,
    name: project.name ?? '',
    created: project.createdAt,
  });

  return path.relative(process.cwd(), document.path);
}

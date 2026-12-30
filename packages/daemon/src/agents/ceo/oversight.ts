/**
 * What the office does for a team's project managers: staff proposals, the
 * lead's completion call and replacing a manager that was lost. The CEO
 * never manages a project itself.
 */

import { newId } from '@svanschooten/ai-office-core/ids';
import {
  AIOfficeError,
  NotFoundError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';
import { TEAM_PROJECT_STATES } from '@svanschooten/ai-office-core/lifecycle';
import { isProjectManager } from '@svanschooten/ai-office-core/roles';
import type {
  ManagerRef,
  ProjectOversight,
  StaffRequestInput,
} from '@svanschooten/ai-office-core/services';
import type { Project, ProjectId } from '@svanschooten/ai-office-core/types';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import { CLOSED_TASK_STATUSES, Task } from '@svanschooten/ai-office-core/tasks';
import { checkLine } from '@svanschooten/ai-office-core/checks';
import type { MessageRenderer } from '@svanschooten/ai-office-core/message-templates';
import type { PositionCatalog } from '@svanschooten/ai-office-core/config/positions';
import type {
  MessageBus,
  Address,
} from '@svanschooten/ai-office-core/message-bus';
import { notifyUser, resolveNotices } from '../../runtime/user-notices';
import type { StaffRequest } from '../../store/repositories/staff-requests';
import type { WorkerRecord } from '../../store/repositories/workers';
import type { Office } from '../office';
import {
  completionNotes,
  failedAtTheEnd,
  type FinalChecks,
  notComplete,
  notCompleteNotice,
} from './completion';

export interface OversightDeps {
  /** The user approved the result of a completed project before. */
  accept?: ((projectId: ProjectId) => Promise<unknown>) | undefined;
  /** Told of a completed project. */
  completed?: ((projectId: ProjectId) => Promise<void>) | undefined;
  office: Office;
  positions: PositionCatalog;
  messageBus: MessageBus;
  events: EventSink;
  templates: MessageRenderer;
  board: {
    settle<T>(
      projectId: ProjectId,
      decide: (tasks: Task[]) => Promise<T>
    ): Promise<T>;
    finalChecks(
      projectId: ProjectId,
      signal?: AbortSignal
    ): Promise<FinalChecks>;
    checkpoints: {
      /** What the user was asked to look at, for the manager. */
      waiting(projectId: ProjectId): Promise<string | undefined>;
      /** The same once the tasks are finished, when the last ones come. */
      atTheEnd(
        projectId: ProjectId,
        asked: { manager: ManagerRef; summary: string }
      ): Promise<string | undefined>;
      /** It is completed: nothing of it waits any more. */
      forgetCompletion(projectId: ProjectId): Promise<void>;
      /** What the user saw of it is not what it will be. */
      resultChanged(projectId: ProjectId): Promise<void>;
      resultApproved(projectId: ProjectId): Promise<boolean>;
    };
  };
}

/** The most staff one proposal may ask for. */
const MAX_REQUESTED = 5;

export class Oversight implements ProjectOversight {
  /** One loss at a time, so one manager gets one replacement proposal. */
  private losses: Promise<unknown> = Promise.resolve();
  /** Projects whose checks run now, before they are completed. */
  private readonly completing = new Set<ProjectId>();

  constructor(private readonly deps: OversightDeps) {}

  async requestStaff(
    manager: ManagerRef,
    input: StaffRequestInput
  ): Promise<string> {
    const { project, record } = await this.managerOf(manager);
    const root = project.rootDirectory;
    if (this.deps.positions.get(input.positionId, root) === undefined) {
      const available = this.deps.positions.list(root).map(p => p.id);
      throw new AIOfficeError(
        `Unknown position "${input.positionId}". Available: ${available.join(', ')}`
      );
    }
    if (
      !Number.isInteger(input.count) ||
      input.count < 1 ||
      input.count > MAX_REQUESTED
    ) {
      throw new AIOfficeError(`count must be from 1 to ${MAX_REQUESTED}`);
    }
    const open = await this.openRequests(project.id);
    const same = open.find(
      r => r.positionId === input.positionId && r.requestedBy === record.id
    );
    if (same !== undefined) return same.id;
    return this.propose(project, {
      positionId: input.positionId,
      count: input.count,
      reason: input.reason,
      requestedBy: record.id,
      lead: false,
      workstream: record.config.workstream,
    });
  }

  async completeProject(
    manager: ManagerRef,
    summary: string,
    signal?: AbortSignal
  ): Promise<string | undefined> {
    const { project, record } = await this.managerOf(manager);
    if (record.config.lead === false) {
      throw new AIOfficeError(
        'Only the lead project manager can complete the project; report to the lead instead'
      );
    }
    const { office, board } = this.deps;
    // Checks on a project that can't be completed anyway would be for nothing
    let tasks = await board.settle(project.id, async now => {
      mayComplete(project, now);
      return now;
    });
    const asked = await board.checkpoints.waiting(project.id);
    if (asked !== undefined) return asked;
    let final: FinalChecks;
    let completed: boolean;
    let waits: string | undefined;
    do {
      final = await this.checkResult(project, signal);
      const checked = tasks;
      // Looked at again and done with the board held, so no task slips in
      // between. Work finished while the checks ran has them run again.
      [tasks, completed] = await board.settle(project.id, async now => {
        mayComplete(project, now);
        if (!sameBoard(checked, now)) return [now, false];
        // What the user wants to see before it is over, with the checks passed
        waits = await board.checkpoints.atTheEnd(project.id, {
          manager,
          summary,
        });
        if (waits !== undefined) return [now, true];
        await office.lifecycle.project(
          project,
          'complete',
          `worker:${record.id}`
        );
        return [now, true];
      });
    } while (!completed);
    if (waits === undefined) {
      await board.checkpoints.forgetCompletion(project.id);
    } else {
      return `The project is not completed yet. ${waits}`;
    }
    await this.close(project, `worker:${record.id}`, () =>
      new ProjectDocument(project.rootDirectory).update(doc =>
        doc.setStatus(project.status)
      )
    );
    const notes = completionNotes(tasks, final);
    await notifyUser(office.getDatabase().messages, {
      notify: {
        kind: 'finished',
        text: `${project.name ?? project.id} is completed`,
      },
      subject: 'Project Completed',
      markdown: `${this.deps.templates.render(
        'project_completed',
        {
          projectName: project.name ?? project.id,
          projectId: project.id,
          summary,
        },
        this.deps.positions.get(record.config.position, project.rootDirectory)
          ?.messages
      )}${notes === '' ? '' : `\n\n${notes}`}`,
      projectId: project.id,
      metadata: { projectId: project.id, completed: project.id },
    });
    // They looked at the result already: don't ask for the same again
    if (await board.checkpoints.resultApproved(project.id)) {
      await this.deps.accept?.(project.id).catch((error: unknown) => {
        Logger.warn(`Could not accept the result of ${project.id}`, {
          error: errorMessage(error),
        });
      });
    }
    Logger.info(`Project ${project.id} completed`, { by: record.id });
    // The project is completed whether or not something is learned from it
    await this.learnFrom(project.id);
    return undefined;
  }

  private async learnFrom(projectId: ProjectId): Promise<void> {
    await this.deps.completed?.(projectId).catch((error: unknown) => {
      Logger.warn(`Could not have anything learned from ${projectId}`, {
        error: errorMessage(error),
      });
    });
  }

  /**
   * A small job is completed by its worker handing it in: its checks ran
   * then, and it has no manager to look at it.
   */
  async completeJob(projectId: ProjectId): Promise<void> {
    const { office, board } = this.deps;
    const project = office.getProject(projectId);
    if (project?.kind !== 'job') throw new NotFoundError('Job', projectId);
    const last = await board.settle(projectId, async tasks => {
      mayComplete(project, tasks);
      await office.lifecycle.project(project, 'complete', 'system');
      return tasks.filter(t => t.status === 'done').at(-1);
    });
    await this.close(project, 'system');
    const name = project.name ?? projectId;
    const checked = (last?.checkRun?.results ?? []).map(
      result => `- ${checkLine(result)}`
    );
    await notifyUser(office.getDatabase().messages, {
      notify: { kind: 'finished', text: `${name} is done` },
      subject: 'Job done',
      markdown: `Your job "${name}" is done.\n\n${last?.note ?? ''}${checked.length === 0 ? '' : `\n\nIts checks:\n${checked.join('\n')}`}\n\nAccept it with \`ai-office project accept ${projectId}\`, or have something changed: \`ai-office project change "<what to change>" ${projectId}\`.`,
      projectId,
      metadata: { projectId, completed: projectId },
    });
    Logger.info(`Job ${projectId} completed`, { by: last?.owner });
    await this.learnFrom(projectId);
  }

  /** What follows when the work in a project is completed. */
  private async close(
    project: Project,
    actor: string,
    show?: () => Promise<unknown>
  ): Promise<void> {
    const { office, events } = this.deps;
    await events.emit({
      type: 'project.completed',
      actor,
      projectId: project.id,
      data: {},
    });
    await show?.();
    // Nobody searches its documents any more; reopening it starts again
    await office.stopProjectEngine(project.id).catch((error: unknown) => {
      Logger.warn(`Could not stop indexing project ${project.id}`, {
        error: errorMessage(error),
      });
    });
  }

  async awaitsCompletion(manager: ManagerRef): Promise<boolean> {
    const { project, record } = await this.managerOf(manager);
    if (record.config.lead === false) return false;
    const reason = await this.deps.board.settle(project.id, async tasks =>
      whyNotComplete(project, tasks)
    );
    return (
      reason === undefined &&
      (await this.deps.board.checkpoints.waiting(project.id)) === undefined &&
      !(await this.waitsForUser(project.id))
    );
  }

  async awaitsPlan(manager: ManagerRef): Promise<boolean> {
    const { project, record } = await this.managerOf(manager);
    return (
      record.config.lead === true &&
      project.status === 'planning' &&
      !(await this.waitsForUser(project.id))
    );
  }

  /** Whether a question or an escalation of the project is still open. */
  private async waitsForUser(projectId: string): Promise<boolean> {
    const inbox = await this.deps.office.getDatabase().getInbox();
    return inbox.some(
      m =>
        m.projectId === projectId &&
        (m.status === 'awaiting_user' ||
          (m.intent === 'escalation' && m.status === 'pending'))
    );
  }

  /**
   * Run the required checks on the result. Nothing the manager does with the
   * tasks gets around them. The user hears of a failure once, not at each try.
   */
  private async checkResult(
    project: Project,
    signal: AbortSignal | undefined
  ): Promise<FinalChecks> {
    if (this.completing.has(project.id)) {
      throw new AIOfficeError(
        'The checks of the project are running already; wait for them.'
      );
    }
    this.completing.add(project.id);
    try {
      const final = await this.deps.board.finalChecks(project.id, signal);
      const failed = failedAtTheEnd(final);
      const { state, messages } = this.deps.office.getDatabase();
      const told = `failed-at-the-end:${project.id}`;
      if (failed.length === 0) {
        await state.set(told, '');
        await resolveNotices(messages, 'failedAtTheEnd', project.id);
        return final;
      }
      if (((await state.get(told)) ?? '') === '') {
        await notifyUser(messages, {
          notify: {
            kind: 'problems',
            text: `${project.name ?? project.id} can't be completed: its checks fail`,
          },
          ...notCompleteNotice(project, failed),
          projectId: project.id,
          metadata: { projectId: project.id, failedAtTheEnd: project.id },
        });
        await state.set(told, '1');
      }
      // Repairing it changes what the user may have looked at
      await this.deps.board.checkpoints.resultChanged(project.id);
      throw new AIOfficeError(notComplete(failed));
    } finally {
      this.completing.delete(project.id);
    }
  }

  /**
   * A project manager was terminated or can't do its job: pause the project
   * and propose a replacement to the user.
   */
  managerLost(workerId: string, reason: string): Promise<void> {
    const run = this.losses.then(() => this.replace(workerId, reason));
    this.losses = run.catch(() => undefined);
    return run;
  }

  private async replace(workerId: string, reason: string): Promise<void> {
    const { office, events } = this.deps;
    const record = await office.getDatabase().workers.get(workerId);
    if (record === undefined || !isProjectManager(record.config)) return;
    const projectId = record.config.current_project;
    const project =
      projectId === undefined ? undefined : office.getProject(projectId);
    if (project === undefined) return;
    const active =
      TEAM_PROJECT_STATES.includes(project.status) ||
      (project.status === 'paused' &&
        project.pausedFrom !== undefined &&
        TEAM_PROJECT_STATES.includes(project.pausedFrom));
    if (!active) return;
    const requests = await office
      .getDatabase()
      .staffRequests.list({ projectId: project.id });
    // One that was rejected is proposed again
    if (
      requests.some(r => r.replaces === workerId && r.status !== 'rejected')
    ) {
      return;
    }

    Logger.warn(`Project ${project.id} lost a project manager`, {
      workerId,
      reason,
    });
    await office.pauseBySystem(project.id, 'project_manager');
    await events.emit({
      type: 'project.manager_lost',
      actor: 'system',
      projectId: project.id,
      workerId,
      data: { workerId, reason },
    });
    await this.propose(project, {
      positionId: record.config.position,
      count: 1,
      reason: `Replaces project manager ${record.config.name}: ${reason}`,
      requestedBy: 'ceo',
      replaces: workerId,
      lead: record.config.lead !== false,
      workstream: record.config.workstream,
    });
  }

  openRequests(projectId?: ProjectId): Promise<StaffRequest[]> {
    return this.deps.office.getDatabase().staffRequests.list({
      ...(projectId === undefined ? {} : { projectId }),
      status: 'proposed',
    });
  }

  async requireOpenRequest(id: string): Promise<StaffRequest> {
    const request = await this.deps.office.getDatabase().staffRequests.get(id);
    if (request === undefined) throw new NotFoundError('Staff request', id);
    return request;
  }

  /** Tell the manager who asked what the user decided. */
  async answer(request: StaffRequest, markdown: string): Promise<void> {
    if (request.requestedBy === 'ceo') return;
    await this.deps.messageBus
      .publish({
        id: newId(),
        from: 'ceo',
        to: `worker:${request.requestedBy}` as Address,
        intent: 'inform',
        subject: 'Staff request',
        markdown,
        projectId: request.projectId,
        createdAt: new Date().toISOString(),
      })
      .catch(error => {
        Logger.warn('Could not answer a staff request', {
          requestId: request.id,
          error: errorMessage(error),
        });
      });
  }

  private async propose(
    project: Project,
    fields: Omit<
      StaffRequest,
      'id' | 'projectId' | 'status' | 'createdAt' | 'updatedAt'
    >
  ): Promise<string> {
    const id = `staff-${newId()}`;
    await this.deps.office
      .getDatabase()
      .staffRequests.add({ ...fields, id, projectId: project.id });
    await this.deps.events.emit({
      type: 'staff.requested',
      actor:
        fields.requestedBy === 'ceo' ? 'ceo' : `worker:${fields.requestedBy}`,
      projectId: project.id,
      data: {
        requestId: id,
        positionId: fields.positionId,
        count: fields.count,
        replaces: fields.replaces,
      },
    });
    return id;
  }

  private async managerOf(
    manager: ManagerRef
  ): Promise<{ project: Project; record: WorkerRecord }> {
    const record = await this.deps.office
      .getDatabase()
      .workers.get(manager.workerId);
    if (
      record === undefined ||
      record.status === 'terminated' ||
      !isProjectManager(record.config) ||
      record.config.current_project !== manager.projectId
    ) {
      throw new AIOfficeError(
        `${manager.name} is not a project manager of project ${manager.projectId}`
      );
    }
    const project = this.deps.office.getProject(manager.projectId);
    if (project === undefined) {
      throw new NotFoundError('Project', manager.projectId);
    }
    return { project, record };
  }
}

/** Whether nothing on the board changed. */
function sameBoard(before: readonly Task[], now: readonly Task[]): boolean {
  return (
    before.length === now.length &&
    before.every(
      (t, i) => t.id === now[i]?.id && t.updatedAt === now[i]?.updatedAt
    )
  );
}

/** Throws unless the project runs and its board is settled. */
function mayComplete(project: Project, tasks: readonly Task[]): void {
  const reason = whyNotComplete(project, tasks);
  if (reason !== undefined) throw new AIOfficeError(reason);
}

/** Why the project can't be completed as its board stands, if it can't. */
function whyNotComplete(
  project: Project,
  tasks: readonly Task[]
): string | undefined {
  if (project.status !== 'executing') {
    return `The project is ${project.status}; only an executing project can be completed`;
  }
  const open = tasks.filter(t => !CLOSED_TASK_STATUSES.includes(t.status));
  if (open.length > 0) {
    return `Not every task is done or cancelled: ${open.map(t => `${t.id} (${t.status})`).join(', ')}`;
  }
  if (!tasks.some(t => t.status === 'done')) {
    return 'No task on the board is done: put the work on the board as tasks, and complete the project once they are done';
  }
  return undefined;
}

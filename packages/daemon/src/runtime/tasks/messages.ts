/**
 * The messages of the task board: handing a task to its owner with what it
 * needs to know, taking that back, and telling the project manager.
 */

import { newId } from '@svanschooten/ai-office-core/ids';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Address, Message } from '@svanschooten/ai-office-core/message';
import type { MessageBus } from '@svanschooten/ai-office-core/message-bus';
import { Task, noteForModel } from '@svanschooten/ai-office-core/tasks';
import type { Project, ProjectId } from '@svanschooten/ai-office-core/types';
import type { OfficeDatabase } from '../../store/office-database';
import type { TaskRecord } from '../../store/repositories/tasks';
import type { BoardChecks } from './checks';
import type { TaskCounts } from './counts';
import { failures } from './reviews';
import type { TaskTeam } from './team';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** What earlier reviews taught a position, in a project's folder. */
export type LessonsFor = (position: string, projectRoot: string) => string[];

export interface TaskMessagesDeps {
  database: OfficeDatabase;
  messageBus: MessageBus;
  project: (id: ProjectId) => Project | undefined;
  /** The lessons for a position (ADR-025), sent along with its tasks. */
  lessons?: LessonsFor | undefined;
}

export class TaskMessages {
  constructor(
    private readonly deps: TaskMessagesDeps,
    private readonly team: TaskTeam,
    private readonly checks: BoardChecks,
    private readonly counts: TaskCounts
  ) {}

  /** Hand a task to its owner; the id of the message, if that worked. */
  async handOut(task: TaskRecord): Promise<string | undefined> {
    const messageId = newId();
    const checks = await this.checks.note(task);
    const lessons = await this.lessonsNote(task);
    const finished =
      task.dependsOn.length === 0
        ? ''
        : `\n\nIt builds on: ${task.dependsOn.join(', ')}.`;
    try {
      await this.deps.messageBus.publish({
        id: messageId,
        from: await this.team.managerAddress(task),
        to: `worker:${task.owner!}`,
        intent: 'delegate',
        lane: 'task',
        subject: `Task ${task.id}: ${task.title}`,
        markdown: `You are assigned task ${task.id}: ${task.title}\n\n${task.description}\n\nDefinition of done: ${task.definitionOfDone}${finished}${task.note === undefined ? '' : `\n\nNote: ${noteForModel(task)}`}${lessons}\n\nCall task_start('${task.id}') when you begin, task_submit when it meets its definition of done, or task_block if you can't go on.${checks}`,
        projectId: task.projectId,
        metadata: { projectId: task.projectId, taskId: task.id },
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      // Handed out at the next change of the board
      Logger.warn(`Could not hand out task ${task.id}`, {
        projectId: task.projectId,
        error: errorMessage(error),
      });
      return undefined;
    }
    return messageId;
  }

  /** What earlier reviews taught the position of the task's owner. */
  private async lessonsNote(task: TaskRecord): Promise<string> {
    const project = this.deps.project(task.projectId);
    const owner = await this.team.ownerOf(task);
    if (project === undefined || owner === undefined) return '';
    const lessons =
      this.deps.lessons?.(owner.config.position, project.rootDirectory) ?? [];
    return lessons.length === 0
      ? ''
      : `\n\nLessons from earlier reviews, for the parts of this task they fit:\n${lessons.map(l => `- ${l}`).join('\n')}`;
  }

  /** Tell the owner of a task, whose turn ended, to go on with it. */
  async carryOn(
    task: Task,
    workerId: string,
    id: string,
    cutShort: boolean,
    lastRun = ''
  ): Promise<void> {
    await this.deps.messageBus.publish({
      id,
      from: `worker:${workerId}`,
      to: `worker:${workerId}`,
      intent: 'delegate',
      lane: 'task',
      subject: `Task ${task.id} (continued): ${task.title}`,
      markdown: `Task ${task.id} is not finished: ${task.title}\n\nDefinition of done: ${task.definitionOfDone}\n\n${cutShort ? CUT_SHORT : ''}Finish it and hand it in with task_submit, or say what stops you with task_block.${lastRun}${failures(task)}`,
      projectId: task.projectId,
      metadata: { projectId: task.projectId, taskId: task.id },
      createdAt: new Date().toISOString(),
    });
  }

  /** Whether something queued will wake the owner of a task for it. */
  async waiting(task: TaskRecord): Promise<boolean> {
    return (
      (await this.queued(task.messageId)) ||
      (await this.queued(this.counts.carryOnMessage(task)))
    );
  }

  /** Whether a message is queued and not yet taken. */
  private async queued(id: string | undefined): Promise<boolean> {
    if (id === undefined) return false;
    return (await this.deps.database.messages.get(id))?.status === 'pending';
  }

  /**
   * Take back a hand-out, or a carry-on, the owner has not started on. One a
   * turn has taken is left to that turn.
   */
  async withdraw(task: TaskRecord): Promise<void> {
    const carryOn = this.counts.carryOnMessage(task);
    if (carryOn !== undefined) {
      await this.deps.database.messages.setStatus(carryOn, 'cancelled', [
        'pending',
      ]);
      this.counts.forgetCarryOnMessage(task);
    }
    if (task.messageId === undefined) return;
    await this.deps.database.messages.setStatus(task.messageId, 'cancelled', [
      'pending',
    ]);
    task.messageId = undefined;
  }

  /** Take back all that is still to be read about a task: it no longer holds. */
  async withdrawNews({ projectId, id }: TaskRecord): Promise<void> {
    const { messages } = this.deps.database;
    for (const message of await messages.forProject(projectId)) {
      if (message.status !== 'pending' || message.to === 'user') continue;
      if (message.metadata?.['taskId'] !== id) continue;
      await messages.setStatus(message.id, 'cancelled', ['pending']);
    }
  }

  /** Take back news a manager has not started on, as newer news replaces it. */
  async replace(id: string | undefined): Promise<void> {
    if (id === undefined) return;
    await this.deps.database.messages.setStatus(id, 'cancelled', ['pending']);
  }

  /** The id of the message, if it was sent. */
  async tellManager(
    projectId: ProjectId,
    from: string,
    message: Pick<Message, 'subject' | 'markdown' | 'metadata'>,
    intent: 'inform' | 'delegate' = 'inform'
  ): Promise<string | undefined> {
    // A small job has none: its worker and the user hear what they need
    if (this.deps.project(projectId)?.kind === 'job') return undefined;
    const id = newId();
    try {
      await this.deps.messageBus.publish({
        id,
        from: from === 'system' ? 'ceo' : (from as Address),
        to: `pm:${projectId}`,
        intent,
        ...message,
        projectId,
        metadata: { ...message.metadata, projectId },
        createdAt: new Date().toISOString(),
      });
      return id;
    } catch (error) {
      Logger.warn('Could not tell the project manager', {
        projectId,
        error: errorMessage(error),
      });
      return undefined;
    }
  }
}

/** Said to an owner whose last turn was stopped, so it doesn't start over. */
const CUT_SHORT =
  "Your last turn was stopped at its limit before you handed it in. Go on from where you were and don't start over: if the work already meets the definition of done, hand it in first.\n\n";

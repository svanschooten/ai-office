/**
 * The user's inbox: questions and notices from the office, and what waits
 * for a decision, gathered in one list.
 */
import { newId } from '@svanschooten/ai-office-core/ids';
import {
  ConflictError,
  NotFoundError,
} from '@svanschooten/ai-office-core/errors';
import { TEAM_PROJECT_STATES } from '@svanschooten/ai-office-core/lifecycle';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { replySubject } from '@svanschooten/ai-office-core/message';
import { openQuestions } from '@svanschooten/ai-office-core/project-questions';
import type { InboxService } from '@svanschooten/ai-office-core/services';
import type { InboxMessage } from '@svanschooten/ai-office-core/message-bus';
import { nonEmpty } from '@svanschooten/ai-office-core/text';
import type { InboxItem, Project } from '@svanschooten/ai-office-core/types';
import { closedMessage } from '../../runtime/user-notices';
import { paused } from '../../standing-still';
import type { ProjectCheckpoints } from './checkpoints';
import type { CeoContext } from './context';

/** The sender of what the office itself asks. */
const FROM_CEO = { senderId: 'ceo', senderName: 'CEO' };

export class OfficeInbox implements InboxService {
  constructor(
    private readonly ctx: CeoContext,
    private readonly checkpoints: Pick<ProjectCheckpoints, 'waiting'>
  ) {}

  /** Everything that waits for the user. */
  async listInbox(): Promise<InboxItem[]> {
    const items = [
      ...(await this.messages()),
      ...(await this.waitingWorkers()),
      ...this.teamProposals(),
      ...(await this.staffRequests()),
      ...(await this.reached()),
      ...this.stoppedProjects(await this.ctx.office.getDatabase().getInbox()),
    ];
    return Array.from(new Map(items.map(item => [item.id, item])).values());
  }

  /** Questions, escalations and notices sent to the user. */
  private async messages(): Promise<InboxItem[]> {
    const messages = await this.ctx.office.getDatabase().getInbox();
    return messages
      .filter(m => m.status === 'awaiting_user' || m.status === 'pending')
      .map(messageItem);
  }

  /** Workers whose state says they wait for input. */
  private async waitingWorkers(): Promise<InboxItem[]> {
    const items: InboxItem[] = [];
    for (const [workerId, worker] of this.ctx.office.getActiveWorkers()) {
      if (!(await worker.isAwaitingInput())) continue;
      const question = await worker.getLastQuestion();
      const { name, current_project } = worker.getConfig();
      items.push({
        id: `q-worker-status-${workerId}`,
        senderId: workerId,
        senderName: name,
        text: nonEmpty(question) ?? 'Awaiting input...',
        createdAt: new Date().toISOString(),
        ...(nonEmpty(current_project) === undefined
          ? {}
          : { projectId: current_project }),
      });
    }
    return items;
  }

  /** Teams that wait for approval. */
  private teamProposals(): InboxItem[] {
    const { office } = this.ctx;
    return Array.from(office.listTeams())
      .filter(([, team]) => team.status === 'proposed')
      .map(([teamId, { projectId }]) => {
        const project = office.getProject(projectId);
        const open = project === undefined ? 0 : openQuestions(project).length;
        const questions =
          open === 0
            ? ''
            : `. It has ${open} open question${open === 1 ? '' : 's'}: see 'ai-office project questions ${projectId}'`;
        return {
          id: `q-approval-${teamId}`,
          ...FROM_CEO,
          text: `Team proposal ${teamId} for project ${projectId} requires approval${questions}`,
          projectId,
          createdAt: new Date().toISOString(),
        };
      });
  }

  /** Staff proposed for a running team. */
  private async staffRequests(): Promise<InboxItem[]> {
    const requests = await this.ctx.oversight.openRequests();
    return requests.map(request => ({
      id: request.id,
      ...FROM_CEO,
      text: `${request.replaces === undefined ? 'Staff request' : 'Replacement'}: ${request.count} x ${request.positionId} for project ${request.projectId}. ${request.reason}. Run 'ai-office approve staff ${request.id}' or 'ai-office reject staff ${request.id}'.`,
      projectId: request.projectId,
      createdAt: request.createdAt,
    }));
  }

  /** Checkpoints where the work waits for the user. */
  private async reached(): Promise<InboxItem[]> {
    const { office } = this.ctx;
    return (await this.checkpoints.waiting()).map(checkpoint => {
      const { id, projectId, text } = checkpoint;
      const project = office.getProject(projectId);
      return {
        id: `checkpoint-${projectId}-${id}`,
        ...FROM_CEO,
        text: `Project '${nonEmpty(project?.name) ?? projectId}' reached checkpoint ${id}: ${text}. The work waits for you. See what changed with 'ai-office checkpoint show ${id} --project ${projectId}', then run 'ai-office checkpoint approve ${id} --project ${projectId}', or ask for a change with 'ai-office checkpoint change "<what to change>" ${id} --project ${projectId}'.`,
        projectId,
        createdAt: checkpoint.reachedAt ?? checkpoint.createdAt,
      };
    });
  }

  /** Projects that are paused, or that nobody works on any more. */
  private stoppedProjects(inbox: InboxMessage[]): InboxItem[] {
    return (
      this.ctx.office
        .listProjects()
        // One held back has its own notice, and can't be resumed
        .filter(project => !this.ctx.reachesOffice(project))
        .filter(p => p.status === 'paused' || this.isInterrupted(p))
        .map(project => {
          const name = `Project '${nonEmpty(project.name) ?? project.id}'`;
          return {
            id: `resume-${project.id}`,
            ...FROM_CEO,
            ...(project.status === 'paused'
              ? {
                  text: whyPaused(name, project, inbox),
                  action: 'go_on_project' as const,
                }
              : { text: `${name} ${howToGoOn(project)}` }),
            projectId: project.id,
            createdAt: project.updatedAt,
          };
        })
    );
  }

  /** Whether a project should have a team at work, and has none. */
  private isInterrupted(project: Project): boolean {
    const workers = Array.from(this.ctx.office.getActiveWorkers().values());
    return (
      TEAM_PROJECT_STATES.includes(project.status) &&
      this.ctx.currentProjectId !== project.id &&
      !workers.some(w => w.getConfig().current_project === project.id)
    );
  }

  /**
   * Respond to an inbox item
   * @param messageId Message ID to respond to
   * @param response Response text
   */
  async respondToInbox(messageId: string, response: string): Promise<void> {
    this.ctx.requireRunning();
    const database = this.ctx.office.getDatabase();

    // 1. Try to find the message in the Message Bus inbox
    const busInbox = await database.getInbox();
    const originalMessage = busInbox.find(m => m.id === messageId);

    if (originalMessage) {
      requireNoCall(originalMessage);
      Logger.info(`CEO is responding to message ${messageId}`, {
        to: originalMessage.from,
      });

      await this.ctx.messageBus.publish({
        id: newId(),
        // What the CEO wrote itself is answered by the user, as a request: it
        // does nothing with anything else. Others asked the user through it
        ...(originalMessage.from === 'ceo'
          ? {
              from: 'user',
              intent: 'request',
              threadId: originalMessage.threadId,
            }
          : { from: 'ceo', intent: 'response' }),
        to: originalMessage.from,
        subject: replySubject(originalMessage.subject),
        markdown: response,
        replyTo: messageId,
        projectId: originalMessage.projectId,
        createdAt: new Date().toISOString(),
      });

      await database.updateInboxMessageStatus(messageId, 'completed');

      return;
    }

    // 2. Handle synthetic IDs
    if (messageId.startsWith('q-approval-')) {
      throw new ConflictError(
        `This is a team approval request. Please use 'ai-office approve team ${messageId.replace('q-approval-team-', '')}' instead.`
      );
    }

    if (messageId.startsWith('staff-')) {
      throw new ConflictError(
        `This is a staff proposal. Please use 'ai-office approve staff ${messageId}' or 'ai-office reject staff ${messageId}'.`
      );
    }

    if (messageId.startsWith('resume-')) {
      throw new ConflictError(
        `This is a project resumption prompt. Please use 'ai-office project resume ${messageId.replace('resume-', '')}' instead.`
      );
    }

    requireNoCheckpoint(messageId);

    throw new NotFoundError('Inbox item', messageId);
  }

  /**
   * Dismiss an inbox item
   * @param messageId Message ID to dismiss
   */
  async dismissInboxItem(messageId: string): Promise<void> {
    this.ctx.requireRunning();
    const database = this.ctx.office.getDatabase();

    // 1. Try to find the message in the Message Bus inbox
    const busInbox = await database.getInbox();
    const originalMessage = busInbox.find(m => m.id === messageId);

    if (originalMessage) {
      requireNoCall(originalMessage);
      Logger.info(`CEO is dismissing message ${messageId}`);

      await database.updateInboxMessageStatus(messageId, 'cancelled');
      await this.ctx.events.emit(
        closedMessage(originalMessage, 'cancelled', 'user')
      );

      return;
    }

    // 2. Handle synthetic IDs
    if (messageId.startsWith('q-approval-')) {
      throw new ConflictError(
        `This is a team approval request. Use 'ai-office approve team' to approve or it will stay in the inbox.`
      );
    }

    if (messageId.startsWith('staff-')) {
      throw new ConflictError(
        `This is a staff proposal. Use 'ai-office approve staff' or 'ai-office reject staff'.`
      );
    }

    if (messageId.startsWith('resume-')) {
      throw new ConflictError(
        `This is a project resumption prompt. Use 'ai-office project resume' to continue.`
      );
    }

    requireNoCheckpoint(messageId);

    throw new NotFoundError('Inbox item', messageId);
  }
}

/** A message to the user, as an item of the inbox. */
function messageItem(message: InboxMessage): InboxItem {
  const { metadata } = message;
  const item = {
    id: message.id,
    senderId: message.from,
    senderName: (metadata?.workerName as string) || message.from,
    projectId: message.projectId,
    createdAt: message.receivedAt,
  };
  const text = `${message.subject}\n\n${message.markdown}`;
  // A worker's question for the user
  if (message.status === 'awaiting_user') {
    return { ...item, text: message.markdown };
  }
  if (message.intent === 'escalation') {
    const fields = metadata?.['fields'] as Record<string, unknown> | undefined;
    return { ...item, text, fields };
  }
  return {
    ...item,
    text: `[${message.intent}] ${text}`,
    action: ACTIONS.find(([key]) => metadata?.[key] !== undefined)?.[1],
  };
}

/** What a notice lets the user do, by the metadata that says so. */
const ACTIONS: readonly (readonly [string, InboxItem['action']])[] = [
  ['connectProvider', 'connect_provider'],
  ['webSearch', 'connect_search'],
  ['restartSettings', 'restart'],
  ['refusedSettings', 'restart'],
  ['jobStopped', 'continue_job'],
];

/** Why a project stands still, and the command that sets it going. */
function howToGoOn({ id, status }: Project): string {
  if (status === 'awaiting_plan_approval') {
    return `is awaiting plan approval. Run 'ai-office approve plan ${id}' to approve the plan and start execution.`;
  }
  return `was interrupted. Run 'ai-office project resume ${id}' to continue.`;
}

/** Why a project is paused and what helps; the first line has no command. */
function whyPaused(
  name: string,
  project: Project,
  inbox: InboxMessage[]
): string {
  const { reason, steps } = paused(project, inbox);
  return `${name}: ${reason}.\n\n${[
    ...steps,
    `Or call it off: ai-office project cancel ${project.id}`,
  ].join('\n')}`;
}

/** A call that waits is allowed or refused, never just answered. */
function requireNoCall({ id, status, metadata }: InboxMessage): void {
  if (metadata?.['connectionCall'] === undefined) return;
  if (status !== 'awaiting_user') return;
  throw new ConflictError(
    `This is a call that waits for you, and a reply doesn't answer it. See it and how to answer with 'ai-office connection call ${id}'.`
  );
}

/** A checkpoint has answers of its own. */
function requireNoCheckpoint(messageId: string): void {
  if (!messageId.startsWith('checkpoint-')) return;
  const id = messageId.slice(messageId.lastIndexOf('-') + 1);
  throw new ConflictError(
    `This is a checkpoint. Answer it with 'ai-office checkpoint approve ${id}', or ask for a change with 'ai-office checkpoint change "<what to change>" ${id}'.`
  );
}

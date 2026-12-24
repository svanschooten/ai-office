/**
 * The user's inbox: questions and notices from the office, and what waits
 * for a decision, gathered in one list.
 */
import { newId } from '@ai-office/core/ids';
import { ConflictError, NotFoundError } from '@ai-office/core/errors';
import { TEAM_PROJECT_STATES } from '@ai-office/core/lifecycle';
import { Logger } from '@ai-office/core/logger';
import { replySubject } from '@ai-office/core/message';
import type { InboxService } from '@ai-office/core/services';
import type { InboxItem } from '@ai-office/core/types';
import { closedMessage } from '../../runtime/user-notices';
import type { CeoContext } from './context';

export class OfficeInbox implements InboxService {
  constructor(private readonly ctx: CeoContext) {}

  /**
   * List incoming questions
   */
  async listInbox(): Promise<InboxItem[]> {
    const { office } = this.ctx;
    const questionsMap = new Map<string, InboxItem>();

    // 1. Message Bus Inbox
    const busInbox = await office.getDatabase().getInbox();
    for (const msg of busInbox) {
      if (msg.status === 'awaiting_user') {
        // A worker's question for the user
        questionsMap.set(msg.id, {
          id: msg.id,
          senderId: msg.from,
          senderName: (msg.metadata?.workerName as string) || msg.from,
          text: msg.markdown,
          projectId: msg.projectId,
          createdAt: msg.receivedAt,
        });
      } else if (msg.status === 'pending' && msg.intent === 'escalation') {
        questionsMap.set(msg.id, {
          id: msg.id,
          senderId: msg.from,
          senderName: (msg.metadata?.workerName as string) || msg.from,
          text: `${msg.subject}\n\n${msg.markdown}`,
          projectId: msg.projectId,
          fields: msg.metadata?.['fields'] as
            Record<string, unknown> | undefined,
          createdAt: msg.receivedAt,
        });
      } else if (msg.status === 'pending') {
        questionsMap.set(msg.id, {
          id: msg.id,
          senderId: msg.from,
          senderName: (msg.metadata?.workerName as string) || msg.from,
          text: `[${msg.intent}] ${msg.subject}\n\n${msg.markdown}`,
          projectId: msg.projectId,
          action:
            msg.metadata?.['connectProvider'] !== undefined
              ? 'connect_provider'
              : msg.metadata?.['webSearch'] !== undefined
                ? 'connect_search'
                : msg.metadata?.['restartSettings'] !== undefined
                  ? 'restart'
                  : undefined,
          createdAt: msg.receivedAt,
        });
      }
    }

    // 2. Worker state (awaiting input)
    for (const [workerId, worker] of office.getActiveWorkers().entries()) {
      if (await worker.isAwaitingInput()) {
        const questionText = await worker.getLastQuestion();
        const config = worker.getConfig();
        const id = `q-worker-status-${workerId}`;
        const question: InboxItem = {
          id,
          senderId: workerId,
          senderName: config.name,
          text: questionText || 'Awaiting input...',
          createdAt: new Date().toISOString(),
        };

        if (config.current_project) {
          question.projectId = config.current_project;
        }

        questionsMap.set(id, question);
      }
    }

    // 2. CEO ambiguities
    for (const [projectId, analysis] of office.listAnalyses()) {
      const status = office.getProject(projectId)?.status;
      if (status === 'cancelled' || status === 'archived') continue;
      if (analysis.ambiguities && analysis.ambiguities.length > 0) {
        const id = `q-ceo-${projectId}`;
        questionsMap.set(id, {
          id,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Ambiguities in project ${projectId}: ${analysis.ambiguities.join(', ')}`,
          projectId,
          createdAt: new Date().toISOString(),
        });
      }
    }

    // 3. Team proposals awaiting approval
    for (const [teamId, teamInfo] of office.listTeams()) {
      if (teamInfo.status === 'proposed') {
        const id = `q-approval-${teamId}`;
        questionsMap.set(id, {
          id,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Team proposal ${teamId} for project ${teamInfo.projectId} requires approval`,
          projectId: teamInfo.projectId,
          createdAt: new Date().toISOString(),
        });
      }
    }

    // Staff proposed for a running team
    for (const request of await this.ctx.oversight.openRequests()) {
      questionsMap.set(request.id, {
        id: request.id,
        senderId: 'ceo',
        senderName: 'CEO',
        text: `${request.replaces === undefined ? 'Staff request' : 'Replacement'}: ${request.count} x ${request.positionId} for project ${request.projectId}. ${request.reason}. Run 'ai-office approve staff ${request.id}' or 'ai-office reject staff ${request.id}'.`,
        projectId: request.projectId,
        createdAt: request.createdAt,
      });
    }

    // 4. Resumption prompts for paused or interrupted projects
    for (const project of office.listProjects()) {
      const isInterrupted =
        TEAM_PROJECT_STATES.includes(project.status) &&
        this.ctx.currentProjectId !== project.id &&
        !Array.from(office.getActiveWorkers().values()).some(
          w => w.getConfig().current_project === project.id
        );

      // One held back has its own notice, and can't be resumed
      if (this.ctx.reachesOffice(project)) continue;

      if (project.status === 'paused' || isInterrupted) {
        const id = `resume-${project.id}`;
        let reason =
          project.status === 'paused' ? 'is paused' : 'was interrupted';
        let action = `Run 'ai-office project resume ${project.id}' to continue.`;
        if (project.pauseReason === 'recovered_after_crash') {
          reason = 'was paused after a crash';
        }

        if (project.status === 'awaiting_plan_approval') {
          reason = 'is awaiting plan approval';
          action = `Run 'ai-office approve plan ${project.id}' to approve the plan and start execution.`;
        }

        questionsMap.set(id, {
          id,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Project '${project.name || project.id}' ${reason}. ${action}`,
          projectId: project.id,
          createdAt: project.updatedAt,
        });
      }
    }

    return Array.from(questionsMap.values());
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

    if (messageId.startsWith('q-ceo-')) {
      throw new ConflictError(
        `This is a CEO ambiguity prompt. Please use 'ai-office project re-evaluate ${messageId.replace('q-ceo-', '')}' instead.`
      );
    }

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

    if (messageId.startsWith('q-ceo-')) {
      throw new ConflictError(
        `This is a CEO ambiguity prompt. Use 'ai-office project re-evaluate' to resolve.`
      );
    }

    throw new NotFoundError('Inbox item', messageId);
  }
}

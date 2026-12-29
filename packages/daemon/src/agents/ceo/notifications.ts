/**
 * What the user is told of without looking: what waits for them, and what
 * ended. Decided here, so that every client tells the same.
 */
import {
  notificationOf,
  type Notification,
} from '@svanschooten/ai-office-core/notifications';
import type { InboxMessage } from '@svanschooten/ai-office-core/message-bus';
import type { CeoContext } from './context';

type NotificationSettings = CeoContext['globalConfig']['notifications'];

export class OfficeNotifications {
  constructor(private readonly ctx: CeoContext) {}

  async read(): Promise<{
    settings: NotificationSettings;
    items: Notification[];
  }> {
    const { notifications } = this.ctx.globalConfig;
    return { settings: notifications, items: await this.list(notifications) };
  }

  /** Those of the kinds that are switched on, the oldest first. */
  private async list({ kinds }: NotificationSettings) {
    const all: Notification[] = [
      ...this.teams(),
      ...this.plans(),
      ...(await this.staff()),
      ...(await this.messages()),
    ];
    return all
      .filter(({ kind }) => kinds[kind])
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  private nameOf(projectId: string | undefined): string {
    const project =
      projectId === undefined
        ? undefined
        : this.ctx.office.getProject(projectId);
    return project?.name ?? projectId ?? 'the office';
  }

  private teams(): Notification[] {
    return Array.from(this.ctx.office.listTeams())
      .filter(([, team]) => team.status === 'proposed')
      .map(([id, { projectId }]) => ({
        id,
        kind: 'approvals',
        text: `The team for ${this.nameOf(projectId)} waits for your approval`,
        projectId,
        createdAt: this.ctx.office.getProject(projectId)?.updatedAt ?? '',
      }));
  }

  private plans(): Notification[] {
    return this.ctx.office
      .listProjects()
      .filter(({ status }) => status === 'awaiting_plan_approval')
      .map(({ id, updatedAt }) => ({
        id: `plan-${id}`,
        kind: 'approvals',
        text: `The plan of ${this.nameOf(id)} waits for your approval`,
        projectId: id,
        createdAt: updatedAt,
      }));
  }

  private async staff(): Promise<Notification[]> {
    const requests = await this.ctx.oversight.openRequests();
    return requests.map(({ id, projectId, replaces, createdAt }) => ({
      id,
      kind: 'approvals',
      text: `${this.nameOf(projectId)} asks for ${replaces === undefined ? 'more staff' : 'a replacement'}`,
      projectId,
      createdAt,
    }));
  }

  /** Questions, answers, escalations and the office's own notices. */
  private async messages(): Promise<Notification[]> {
    const inbox = await this.ctx.office.getDatabase().getInbox();
    // It has the newest first
    return inbox
      .filter(m => m.status === 'awaiting_user' || m.status === 'pending')
      .map(message => ({
        ...this.told(message),
        id: message.id,
        projectId: message.projectId,
        createdAt: message.receivedAt,
      }))
      .reverse();
  }

  private told(message: InboxMessage): Pick<Notification, 'kind' | 'text'> {
    const { metadata, projectId, status, intent } = message;
    const name = metadata?.['workerName'];
    const sender =
      message.from === 'ceo'
        ? 'The CEO'
        : typeof name === 'string' && name !== ''
          ? name
          : 'Someone';
    if (status === 'awaiting_user' || intent === 'request') {
      return {
        kind: 'questions',
        text: `${sender} has a question about ${this.nameOf(projectId)}`,
      };
    }
    if (intent === 'response') {
      const about =
        projectId === undefined ? '' : ` about ${this.nameOf(projectId)}`;
      return {
        kind: 'answers',
        text: `${sender} answered your message${about}`,
      };
    }
    if (intent === 'escalation') {
      return {
        kind: 'questions',
        text: `${this.nameOf(projectId)} needs a decision from you`,
      };
    }
    return notificationOf(metadata);
  }
}

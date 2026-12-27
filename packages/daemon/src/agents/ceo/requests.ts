/**
 * What workers and the user send the CEO: requests, which its model answers,
 * and the project managers' reports, which are recorded.
 */
import type { Agent } from '@mastra/core/agent';
import { z } from 'zod';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import { newId } from '@svanschooten/ai-office-core/ids';
import { ENDED_PROJECT_STATES } from '@svanschooten/ai-office-core/lifecycle';
import { Logger } from '@svanschooten/ai-office-core/logger';
import {
  replySubject,
  type Message,
} from '@svanschooten/ai-office-core/message';
import type { MessageBus } from '@svanschooten/ai-office-core/message-bus';
import { isProjectManager } from '@svanschooten/ai-office-core/roles';
import type { TaskBoard } from '@svanschooten/ai-office-core/tasks';
import type { Project } from '@svanschooten/ai-office-core/types';
import { InvalidOutputError } from '../../runtime/model-call';
import { answerByTool, answersByTool } from '../answer-tool';
import type { CallMeter, ModelCallOptions } from '../base-agent';
import type { Office } from '../office';
import {
  PROGRESS_RULES,
  officeProgress,
  projectProgress,
  questionsNote,
} from './progress';
import { SEND_REPLY } from './send-reply';

const StatusReportSchema = z.object({
  status: z.string(),
  done: z.string(),
  next: z.string(),
  blockers: z.string(),
  risks: z.string(),
});

export interface RequestsDeps {
  office: Office;
  messageBus: MessageBus;
  board: Pick<TaskBoard, 'list'>;
  events: EventSink;
  /** The CEO's model, once it is set up. */
  agent: () => Agent | null;
  backendType: () => string | null;
  callModel: <T>(
    call: (feedback: string | undefined, meter: CallMeter) => Promise<T>,
    options: ModelCallOptions<T>
  ) => Promise<T>;
  beforeStep: (step: { stepNumber: number }) => Promise<undefined>;
}

export class CeoRequests {
  constructor(private readonly deps: RequestsDeps) {}

  /**
   * A worker or the user asked the CEO something, or handed it work. A plan
   * submission was handled when it arrived; anything else gets an answer from the
   * CEO's model, so the asker is never left waiting.
   */
  async answer(request: Message): Promise<void> {
    const manager = await this.managerFor(request);
    if (
      request.subject === 'Submit Plan' &&
      request.from !== 'user' &&
      manager === undefined
    ) {
      return;
    }
    // The CEO never manages a project: its workers ask their manager
    if (manager !== undefined) {
      await this.reply(
        request,
        "Ask your project manager: send this to 'pm' with ask_worker."
      );
      return;
    }
    const agent = this.deps.agent();
    if (agent === null) throw new Error('CEO model is not set up');
    const projectId = projectOf(request);
    const project =
      projectId === undefined
        ? undefined
        : this.deps.office.getProject(projectId);
    const byUser = request.from === 'user';
    const context = await this.progressFor(project, byUser);
    const prompt =
      `${byUser ? 'The user' : request.from} asks you (${request.intent}):\n\n${request.markdown}\n\n` +
      `${context}\n\nAnswer briefly and concretely.` +
      (byUser
        ? ''
        : ' If only the user can decide, say so and tell them to use the ask_user tool.');
    const type = this.deps.backendType();
    let answer = '';
    let byTool = false;
    try {
      await this.deps.callModel(
        async (feedback, meter) => {
          const ask =
            feedback === undefined
              ? prompt
              : `${prompt}\n\nYour previous answer was not usable: ${feedback}`;
          answer = '';
          byTool = false;
          if (answersByTool(type)) {
            const reply = await answerByTool(agent, ask, SEND_REPLY, {
              backendType: type,
              meter,
              beforeStep: this.deps.beforeStep,
            });
            if (reply !== undefined) {
              byTool = true;
              answer = reply.given?.message.trim() ?? reply.text;
              return reply.result;
            }
          }
          const response = await agent.generate([ask], {
            maxSteps: 1,
            onStepFinish: meter.onStepFinish,
            abortSignal: meter.signal,
            prepareStep: this.deps.beforeStep,
          });
          answer = response.text;
          return response;
        },
        {
          projectId,
          validate: () =>
            answer.trim() === ''
              ? `it was empty. ${byTool ? 'Call send_reply with your answer.' : 'Answer in plain text.'}`
              : undefined,
        }
      );
    } catch (error) {
      if (!(error instanceof InvalidOutputError)) throw error;
      // Never an empty reply: the asker would wait on nothing
      Logger.warn('CEO gave no answer to a request', {
        requestId: request.id,
        from: request.from,
      });
      answer =
        'The CEO could not answer this.' +
        (byUser ? '' : ' If only the user can decide, use the ask_user tool.');
    }
    await this.reply(request, answer);
  }

  /**
   * What the CEO may say of the progress: the request's project with its task
   * board, or, when the user asks without one, every open project.
   */
  private async progressFor(
    project: Project | undefined,
    byUser: boolean
  ): Promise<string> {
    if (project !== undefined) {
      const [tasks, workers] = await Promise.all([
        this.deps.board.list(project.id),
        this.deps.office.getDatabase().workers.list(),
      ]);
      const names = new Map(workers.map(w => [w.id, w.config.name]));
      return [
        projectProgress(project, tasks, id => names.get(id) ?? id),
        ...(byUser ? questionsNote(project) : []),
        PROGRESS_RULES,
      ].join('\n\n');
    }
    // Workers hear of their own project only
    if (!byUser) return 'No project is linked to this request.';
    // A failed one too: the user can still have it evaluated again
    const open = this.deps.office
      .listProjects()
      .filter(p => !ENDED_PROJECT_STATES.includes(p.status));
    const projects = await Promise.all(
      open.map(async p => ({
        project: p,
        tasks: await this.deps.board.list(p.id),
      }))
    );
    return `${officeProgress(projects)}\n\n${PROGRESS_RULES}`;
  }

  private async reply(request: Message, markdown: string): Promise<void> {
    const projectId = projectOf(request);
    await this.deps.messageBus.publish({
      id: newId(),
      from: 'ceo',
      to: request.from,
      intent: 'response',
      subject: replySubject(request.subject),
      markdown,
      replyTo: request.id,
      // In the conversation the user asked in. A worker's answer begins its
      // own: mail waits for what is open before it in its conversation
      threadId: request.from === 'user' ? request.threadId : undefined,
      projectId,
      metadata: projectId === undefined ? undefined : { projectId },
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * The project manager the sender of a request should have asked: set when
   * it is a plain worker whose project has one.
   */
  async managerFor(request: Message): Promise<string | undefined> {
    const workers = await this.deps.office.getDatabase().workers.listActive();
    const sender = workers.find(w => `worker:${w.id}` === request.from);
    if (sender === undefined || isProjectManager(sender.config)) {
      return undefined;
    }
    const projectId = sender.config.current_project;
    if (projectId === undefined) return undefined;
    return workers.find(
      w => w.config.current_project === projectId && isProjectManager(w.config)
    )?.id;
  }

  /** Mail from workers; the lead managers' reports are recorded. */
  async record(mail: Message): Promise<void> {
    const projectId = projectOf(mail);
    if (projectId === undefined || !this.deps.office.getProject(projectId))
      return;
    if (mail.metadata?.['report'] !== true) return;
    const report = StatusReportSchema.safeParse(mail.metadata['fields']);
    if (!report.success) return;
    Logger.info(`Status report for project ${projectId}`, {
      from: mail.from,
      status: report.data.status,
    });
    await this.deps.events.emit({
      type: 'project.status_reported',
      actor: mail.from,
      projectId,
      data: report.data,
    });
  }
}

/** The project a message belongs to. */
export function projectOf(message: Message): string | undefined {
  const payload = message.metadata?.['payload'] as
    { projectId?: unknown } | null | undefined;
  const fromMetadata = message.metadata?.['projectId'] ?? payload?.projectId;
  return (
    message.projectId ??
    (typeof fromMetadata === 'string' ? fromMetadata : undefined)
  );
}

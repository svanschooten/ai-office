/**
 * Notices projects in planning or execution where nothing moves: after the configured time
 * without progress the project manager is asked once; if that changes
 * nothing for as long again, the user is told once. Never in a loop. Time that
 * the office was off, the PC slept or a backend was away doesn't count.
 */

import { newId } from '@svanschooten/ai-office-core/ids';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { MessageBus } from '@svanschooten/ai-office-core/message-bus';
import type { Project } from '@svanschooten/ai-office-core/types';
import type { OfficeDatabase } from '../store/office-database';
import { notifyUser } from './user-notices';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

export interface StallMonitorDeps {
  database: OfficeDatabase;
  messageBus: MessageBus;
  projects: () => readonly Project[];
  /**
   * Whether the project is being worked on or can't be: a turn runs, or it
   * waits for a team slot.
   */
  isBusy: (projectId: string) => boolean;
  /** Whether somebody of it waits for a backend that can't be reached. */
  waitsForBackend?: ((projectId: string) => boolean) | undefined;
  /** Whether nothing can go on before the user answers at a checkpoint. */
  waitsAtCheckpoint?: ((projectId: string) => Promise<boolean>) | undefined;
  /** What the project manager has to say of a checkpoint before work goes on. */
  unplaced?: ((projectId: string) => Promise<string | undefined>) | undefined;
  /** Minutes without progress that make a stall; undefined turns it off. */
  minutes: number | undefined;
  now?: () => number;
}

interface Stall {
  /** The progress the stall was noticed after. */
  since: string;
  stage: 'pinged' | 'escalated';
  at: number;
}

const MINUTE = 60_000;
/** A check this many times later than planned: the PC slept. */
const SLEPT = 3;

export class StallMonitor {
  private timer: NodeJS.Timeout | undefined;
  private minutes: number | undefined;
  private checking: Promise<void> | undefined;
  /** Since when the office has been at work without a break. */
  private awakeSince = 0;
  /** When each project last waited for a backend. */
  private readonly held = new Map<string, number>();

  constructor(private readonly deps: StallMonitorDeps) {
    this.minutes = deps.minutes;
  }

  start(): void {
    this.awakeSince = this.now();
    this.watch();
  }

  private watch(): void {
    this.stopTimer();
    if (this.minutes === undefined || this.minutes === 0) return;
    const every = Math.min(MINUTE, (this.minutes * MINUTE) / 2);
    let last = this.now();
    this.timer = setInterval(() => {
      const now = this.now();
      if (now - last > SLEPT * every) this.awakeSince = now;
      last = now;
      void this.check();
    }, every);
    this.timer.unref();
  }

  /** Apply a changed time. */
  configure(minutes: number | undefined): void {
    this.minutes = minutes;
    if (this.timer !== undefined) this.watch();
  }

  async close(): Promise<void> {
    this.stopTimer();
    await this.checking;
  }

  /** Look at every project in planning or execution once. */
  check(): Promise<void> {
    this.checking ??= this.checkAll()
      .catch((error: unknown) => {
        Logger.error('Could not check for stalled projects', {
          error: errorMessage(error),
        });
      })
      .finally(() => {
        this.checking = undefined;
      });
    return this.checking;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private stopTimer(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private async checkAll(): Promise<void> {
    if (this.minutes === undefined || this.minutes === 0) return;
    const limit = this.minutes * MINUTE;
    const now = this.now();
    for (const project of this.deps.projects()) {
      if (project.status !== 'executing' && project.status !== 'planning')
        continue;
      await this.checkProject(project, now, limit);
    }
  }

  private async checkProject(
    project: Project,
    now: number,
    limit: number
  ): Promise<void> {
    const { database } = this.deps;
    if (this.deps.waitsForBackend?.(project.id) === true) {
      this.held.set(project.id, now);
      return;
    }
    const key = `stall:${project.id}`;
    const board = await database.tasks.lastChange(project.id);
    const since =
      board !== undefined && board > project.updatedAt
        ? board
        : project.updatedAt;
    const standing = (from: number) =>
      now - Math.max(from, this.awakeSince, this.held.get(project.id) ?? 0);
    if (standing(Date.parse(since)) < limit) return;
    // A question or a checkpoint that waits for the user is not a stall
    if ((await this.deps.waitsAtCheckpoint?.(project.id)) === true) return;
    const unplaced = await this.deps.unplaced?.(project.id);
    const waiting = (await database.getInbox()).some(
      m =>
        m.projectId === project.id &&
        (m.status === 'awaiting_user' ||
          (m.intent === 'escalation' && m.status === 'pending'))
    );
    if (waiting || this.deps.isBusy(project.id)) return;

    const job = project.kind === 'job';
    // The user was told already, and can help it on
    if (
      job &&
      (await database.tasks.list(project.id)).some(t => t.status === 'blocked')
    ) {
      return;
    }

    const stored = await database.state.get(key);
    const stall =
      stored === undefined ? undefined : (JSON.parse(stored) as Stall);
    const current = stall?.since === since ? stall : undefined;
    if (current === undefined) {
      // Its worker has nobody above it to ask
      if (job) await this.tellOfJob(project, since);
      else await this.ping(project, unplaced);
      await database.state.set(
        key,
        JSON.stringify({
          since,
          stage: job ? 'escalated' : 'pinged',
          at: now,
        } satisfies Stall)
      );
      return;
    }
    if (current.stage !== 'pinged' || standing(current.at) < limit) return;
    await notifyUser(database.messages, {
      notify: {
        kind: 'problems',
        text: `${project.name ?? project.id} has made no progress for a while`,
      },
      subject: 'Project stalled',
      markdown: `Project '${project.name ?? project.id}' has made no progress since ${since}, also after its project manager was asked. ${
        project.status === 'planning'
          ? `It has no plan that waits for your approval: tell the manager what to do with \`ai-office message send pm:${project.id} "<text>"\`.`
          : unplaced === undefined
            ? `Check \`ai-office board show ${project.id}\` and \`ai-office worker list\`.`
            : `Its tasks wait for a checkpoint of yours, and the manager didn't say which tasks that is for. Say it yourself with \`ai-office checkpoint edit <id> --after <tasks> --project ${project.id}\`: \`ai-office task list\` and \`ai-office checkpoint list\` have the ids.`
      }`,
      projectId: project.id,
      metadata: { projectId: project.id, stalledSince: since },
    });
    await database.state.set(
      key,
      JSON.stringify({ since, stage: 'escalated', at: now } satisfies Stall)
    );
  }

  private async tellOfJob(project: Project, since: string): Promise<void> {
    const name = project.name ?? project.id;
    await notifyUser(this.deps.database.messages, {
      notify: {
        kind: 'problems',
        text: `${name} has made no progress for a while`,
      },
      subject: 'Job stalled',
      markdown: `Your job '${name}' has made no progress since ${since}, and its worker isn't at work. Look at it with \`ai-office project show ${project.id}\`, and tell the worker what to do: \`ai-office job continue ${project.id} "<text>"\`.`,
      projectId: project.id,
      metadata: {
        projectId: project.id,
        stalledSince: since,
        jobStopped: project.id,
      },
    });
  }

  private async ping(project: Project, unplaced?: string): Promise<void> {
    try {
      await this.deps.messageBus.publish({
        id: newId(),
        from: 'ceo',
        to: `pm:${project.id}`,
        intent: 'request',
        subject: 'The project stalled',
        markdown:
          project.status === 'planning'
            ? `Project ${project.id} has been in planning for ${this.minutes} minutes without a change, and nobody is working. Finish the Plan section of the project document with manage_project_doc if it isn't there yet, then submit it with submit_plan: nobody starts before the user approves it. Escalate if only the user can help.`
            : `No task of project ${project.id} has changed for ${this.minutes} minutes and nobody is working. Look at the board with task_list. Hand a blocked task back with task_update status 'ready' and a note; a task its owner has can't be handed out again, so give it to someone else with task_assign or cancel it. Complete the project if everything is done. Escalate if only the user can help.${unplaced === undefined ? '' : `\n\n${unplaced}`}`,
        projectId: project.id,
        metadata: { projectId: project.id },
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      Logger.warn('Could not ask about a stalled project', {
        projectId: project.id,
        error: errorMessage(error),
      });
    }
  }
}

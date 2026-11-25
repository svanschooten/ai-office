/**
 * Meters every model call and keeps spending within budgets. A project that
 * reaches its budget (or one of its workers theirs) is paused and the user is
 * told; at the daily cap nobody gets a turn until the next day (UTC).
 */
import type { EventSink } from '../core/events';
import { NO_EVENTS } from '../core/events';
import { Logger } from '../core/logger';
import type { Project, ProjectBudget, ProjectId } from '../core/types';
import type { MessageRepository } from '../store/repositories/messages';
import type {
  UsageFilter,
  UsageGroup,
  UsageRecord,
  UsageRepository,
  UsageTotals,
} from '../store/repositories/usage';
import type { ModelPricing } from './backends/backend-service';
import { emitSafely } from './event-bus';
import { notifyUser } from './user-notices';

/** Tokens (input and output) and cost in US dollars. */
export interface Limit {
  tokens?: number | undefined;
  cost?: number | undefined;
}

export interface TurnLimits {
  /** Most steps of one agent loop. */
  maxSteps?: number | undefined;
  /** An agent loop stops once it used this many tokens. */
  maxTokens?: number | undefined;
}

export interface BudgetSettings {
  /** The budget of a project that has none of its own. */
  project?: Limit | undefined;
  /** For the whole office, per day (UTC). */
  daily?: Limit | undefined;
  /** The share of a budget at which the user is warned. */
  warnAt?: number | undefined;
  turn?: TurnLimits | undefined;
}

/** The projects budgets apply to. */
export interface BudgetProjects {
  get(id: ProjectId): Project | undefined;
  save(id: ProjectId): Promise<void>;
  /** Pause a project that is at work; returns whether it was. */
  pauseForBudget(id: ProjectId): Promise<boolean>;
}

export interface BudgetDeps {
  usage: UsageRepository;
  messages: Pick<MessageRepository, 'insert'>;
  projects: BudgetProjects;
  events?: EventSink | undefined;
  pricing?:
    ((backend: string, model: string) => ModelPricing | undefined) | undefined;
  /** The token budget a worker's position gives it per project. */
  workerLimit?: ((workerId: string) => Promise<number | undefined>) | undefined;
  settings?: BudgetSettings | undefined;
  now?: (() => Date) | undefined;
}

/** How much of one limit is used. */
export interface Spend {
  /** E.g. `project tokens`. */
  scope: string;
  limit: number;
  used: number;
  workerId?: string | undefined;
}

export interface UsageReport {
  totals: UsageTotals;
  groups: UsageGroup[];
  /** With a project filter: its budget and what counts against it. */
  budget?: {
    limit: Limit & { workerTokens?: number | undefined };
    spent: Spend[];
  };
}

const DEFAULT_WARN_AT = 0.8;

export class BudgetService {
  private readonly events: EventSink;
  /** Checks run one at a time, so a limit is acted on once. */
  private checking: Promise<unknown> = Promise.resolve();
  /** The day the daily cap was last reported. */
  private reportedDay: string | undefined;

  constructor(private readonly deps: BudgetDeps) {
    this.events = deps.events ?? NO_EVENTS;
  }

  get turnLimits(): TurnLimits {
    return this.deps.settings?.turn ?? {};
  }

  /**
   * Store one call's usage with its estimated cost, then act on the budgets
   * it counts against, unless the caller does that later with `enforce`.
   */
  async record(
    call: UsageRecord,
    options: { enforce?: boolean | undefined } = {}
  ): Promise<void> {
    await this.deps.usage.insert(
      { ...call, cost: call.cost ?? this.cost(call) },
      this.now().toISOString()
    );
    if (call.projectId !== undefined && options.enforce !== false) {
      await this.enforce(call.projectId, call.workerId);
    }
  }

  /** Warn about, or pause, a project that nears or reached a budget. */
  enforce(projectId: ProjectId, workerId?: string): Promise<void> {
    const check = this.checking.then(() => this.check(projectId, workerId));
    this.checking = check.catch(() => undefined);
    return check;
  }

  /** Why a project can't go on within its budgets, if it can't. */
  async over(projectId: ProjectId): Promise<string | undefined> {
    const project = this.deps.projects.get(projectId);
    if (project === undefined) return undefined;
    const spent = await this.spent(project);
    const full = spent.find(s => s.used >= s.limit);
    return full === undefined ? undefined : describe(full);
  }

  /**
   * Whether a running agent loop should stop: with `pending` tokens not yet
   * recorded, a budget it counts against is used up.
   */
  async exhausted(
    projectId: ProjectId,
    workerId: string | undefined,
    pending: number
  ): Promise<boolean> {
    const project = this.deps.projects.get(projectId);
    if (project === undefined) return false;
    const spent = await this.spent(project, workerId);
    return spent.some(
      s => s.used + (s.scope.endsWith('tokens') ? pending : 0) >= s.limit
    );
  }

  /**
   * When the daily cap is reached: until when nobody should get a turn.
   */
  async blockedUntil(): Promise<Date | undefined> {
    const daily = this.deps.settings?.daily;
    if (daily?.tokens === undefined && daily?.cost === undefined) {
      return undefined;
    }
    const day = this.now().toISOString().slice(0, 10);
    const totals = await this.deps.usage.totals({
      since: `${day}T00:00:00.000Z`,
    });
    const full = measure('daily', daily, totals).find(s => s.used >= s.limit);
    if (full === undefined) return undefined;
    const until = new Date(`${day}T00:00:00.000Z`);
    until.setUTCDate(until.getUTCDate() + 1);
    if (this.reportedDay !== day) {
      this.reportedDay = day;
      this.emit('budget.exceeded', full);
      await notifyUser(this.deps.messages, {
        subject: 'Daily budget reached',
        markdown:
          `The office reached its daily budget (${describe(full)}). No agent ` +
          `gets a turn until ${until.toISOString()}. Raise \`budgets.daily\` ` +
          'in config.yaml and restart to go on sooner.',
      });
    }
    return until;
  }

  async report(filter: UsageFilter = {}): Promise<UsageReport> {
    const report: UsageReport = {
      totals: await this.deps.usage.totals(filter),
      groups: await this.deps.usage.groups(filter),
    };
    const project =
      filter.projectId === undefined
        ? undefined
        : this.deps.projects.get(filter.projectId);
    if (project !== undefined) {
      const { warned: _, ...limit } = {
        ...this.limit(project),
        workerTokens: project.budget?.workerTokens,
      } as ProjectBudget;
      report.budget = { limit, spent: await this.spent(project) };
    }
    return report;
  }

  /** A project's own limits, each falling back to the configured default. */
  private limit(project: Project): ProjectBudget {
    const fallback = this.deps.settings?.project;
    return {
      tokens: project.budget?.tokens ?? fallback?.tokens,
      cost: project.budget?.cost ?? fallback?.cost,
      warned: project.budget?.warned,
    };
  }

  /**
   * What counts against each limit of a project: its own, and those of
   * `workerId`, or of every worker that used something in it.
   */
  private async spent(project: Project, workerId?: string): Promise<Spend[]> {
    const projectId = project.id;
    const result = measure(
      'project',
      this.limit(project),
      await this.deps.usage.totals({ projectId })
    );
    const workers =
      workerId !== undefined
        ? [workerId]
        : await this.deps.usage.workersOf(projectId);
    for (const id of workers) {
      const tokens =
        project.budget?.workerTokens ?? (await this.deps.workerLimit?.(id));
      if (tokens === undefined) continue;
      const totals = await this.deps.usage.totals({ projectId, workerId: id });
      for (const spend of measure('worker', { tokens }, totals)) {
        result.push({ ...spend, workerId: id });
      }
    }
    return result;
  }

  private async check(
    projectId: ProjectId,
    workerId: string | undefined
  ): Promise<void> {
    const project = this.deps.projects.get(projectId);
    if (project === undefined) return;
    const spent = await this.spent(project, workerId);
    const full = spent.find(s => s.used >= s.limit);
    if (full !== undefined) {
      if (await this.deps.projects.pauseForBudget(projectId)) {
        this.emit('budget.exceeded', full, projectId);
        await this.tell(project, 'Budget reached', full, 'It is paused.');
      }
      return;
    }
    const warnAt = this.deps.settings?.warnAt ?? DEFAULT_WARN_AT;
    const near = spent.find(s => s.used >= s.limit * warnAt);
    if (near === undefined || project.budget?.warned === true) return;
    project.budget = { ...project.budget, warned: true };
    await this.deps.projects.save(projectId);
    this.emit('budget.warning', near, projectId);
    await this.tell(
      project,
      'Budget running low',
      near,
      `It is paused when the budget is used up.`
    );
  }

  private async tell(
    project: Project,
    subject: string,
    spend: Spend,
    consequence: string
  ): Promise<void> {
    const name = project.name ?? project.id;
    const option = spend.scope.startsWith('worker')
      ? '--worker-tokens'
      : spend.scope.endsWith('cost')
        ? '--cost'
        : '--tokens';
    Logger.warn(`${subject}: project ${project.id}`, { ...spend });
    await notifyUser(this.deps.messages, {
      subject: `${subject}: ${name}`,
      markdown:
        `Project '${name}' used ${describe(spend)}. ${consequence}\n\n` +
        'To go on, raise the budget and resume:\n\n' +
        `\`ai-office project budget ${project.id} ${option} <number>\`\n` +
        `\`ai-office project resume ${project.id}\``,
      projectId: project.id,
      metadata: { projectId: project.id, budget: spend.scope },
    });
  }

  private cost(call: UsageRecord): number | undefined {
    const price = this.deps.pricing?.(call.backend, call.model);
    if (price === undefined) return undefined;
    return (
      (call.inputTokens * price.input_per_mtok +
        call.outputTokens * price.output_per_mtok) /
      1_000_000
    );
  }

  private emit(
    type: 'budget.warning' | 'budget.exceeded',
    spend: Spend,
    projectId?: string
  ): void {
    emitSafely(this.events, {
      type,
      actor: 'system',
      projectId,
      workerId: spend.workerId,
      data: { scope: spend.scope, limit: spend.limit, used: spend.used },
    });
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }
}

/** What `totals` use of each limit that is set. */
function measure(scope: string, limit: Limit, totals: UsageTotals): Spend[] {
  const result: Spend[] = [];
  if (limit.tokens !== undefined) {
    result.push({
      scope: `${scope} tokens`,
      limit: limit.tokens,
      used: totals.inputTokens + totals.outputTokens,
    });
  }
  if (limit.cost !== undefined) {
    result.push({
      scope: `${scope} cost`,
      limit: limit.cost,
      used: totals.cost,
    });
  }
  return result;
}

function describe(spend: Spend): string {
  const amount = (n: number) =>
    spend.scope.endsWith('cost') ? `$${n.toFixed(4)}` : String(n);
  const who = spend.workerId === undefined ? '' : ` (worker ${spend.workerId})`;
  return `${amount(spend.used)} of ${amount(spend.limit)} ${spend.scope}${who}`;
}

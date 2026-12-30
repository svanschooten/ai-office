/**
 * Meters every model call and keeps spending within budgets. A project that
 * reaches its budget (or one of its workers theirs) is paused and the user is
 * told; at the daily cap nobody gets a turn until the next day (UTC).
 */
import type { EventSink } from '@svanschooten/ai-office-core/events';
import { NO_EVENTS } from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type {
  Project,
  ProjectBudget,
  ProjectId,
} from '@svanschooten/ai-office-core/types';
import type { MessageRepository } from '../store/repositories/messages';
import type {
  UsageFilter,
  UsageGroup,
  RequestTokens,
  UsageRecord,
  UsageRepository,
  UsageTotals,
} from '../store/repositories/usage';
import type { ModelPricing } from './backends/backend-service';
import { emitSafely } from './event-bus';
import type { MessageRenderer } from '@svanschooten/ai-office-core/message-templates';
import { builtinMessageTemplates } from '@svanschooten/ai-office-core/config/message-templates';
import { notifyUser, notifyUserOnce } from './user-notices';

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
  /** The budget of a small job that has none of its own. */
  job?: Limit | undefined;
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
  /** Told what a project cost so far: the user may want to look then. */
  spent?(id: ProjectId, cost: number): Promise<void>;
}

export interface BudgetDeps {
  usage: UsageRepository;
  messages: Pick<MessageRepository, 'insert' | 'mailbox'>;
  projects: BudgetProjects;
  events?: EventSink | undefined;
  pricing?:
    ((backend: string, model: string) => ModelPricing | undefined) | undefined;
  /** The token budget a worker's position gives it per project. */
  workerLimit?: ((workerId: string) => Promise<number | undefined>) | undefined;
  settings?: BudgetSettings | undefined;
  /** The wording of its notices. */
  templates?: MessageRenderer | undefined;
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

/**
 * A turn's agent loop was cut short because a budget it counts against is
 * used up. The turn's input waits until the budget is raised.
 */
export class BudgetExhaustedError extends Error {
  constructor(readonly projectId: string) {
    super(`Project ${projectId} is out of budget`);
    this.name = 'BudgetExhaustedError';
  }
}

export class BudgetService {
  private readonly events: EventSink;
  /** Checks run one at a time, so a limit is acted on once. */
  private checking: Promise<unknown> = Promise.resolve();
  /** The day the daily cap was last reported. */
  private reportedDay: string | undefined;
  /** Backend models without pricing the user was told about. */
  private readonly unpriced = new Set<string>();

  private settings: BudgetDeps['settings'];
  private readonly templates: MessageRenderer;

  constructor(private readonly deps: BudgetDeps) {
    this.settings = deps.settings;
    this.templates = deps.templates ?? builtinMessageTemplates();
    this.events = deps.events ?? NO_EVENTS;
  }

  /** Apply changed limits. */
  configure(settings: BudgetDeps['settings']): void {
    this.settings = settings;
  }

  get turnLimits(): TurnLimits {
    return this.settings?.turn ?? {};
  }

  /**
   * Store one call's usage with its estimated cost, then act on the budgets
   * it counts against, unless the caller does that later with `enforce`.
   */
  async record(
    call: UsageRecord,
    options: { enforce?: boolean | undefined } = {}
  ): Promise<void> {
    const cost = call.cost ?? this.cost(call);
    await this.deps.usage.insert({ ...call, cost }, this.now().toISOString());
    if (cost === undefined) await this.warnUnpriced(call);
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

  /** The budget of a project that may use this much on top of what it did. */
  async raised(
    project: Project,
    more: Pick<ProjectBudget, 'tokens' | 'cost'>
  ): Promise<ProjectBudget> {
    const { inputTokens, outputTokens, cost } = await this.deps.usage.totals({
      projectId: project.id,
    });
    return {
      ...project.budget,
      ...(more.tokens === undefined
        ? {}
        : { tokens: inputTokens + outputTokens + more.tokens }),
      ...(more.cost === undefined ? {} : { cost: cost + more.cost }),
      warned: false,
    };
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
    const daily = this.settings?.daily;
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
        notify: { kind: 'budgets', text: 'The daily budget ran out' },
        subject: 'Daily budget reached',
        markdown: this.templates.render('daily_budget', {
          spent: describe(full),
          until: until.toISOString(),
        }),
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
    const fallback =
      project.kind === 'job' ? this.settings?.job : this.settings?.project;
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
    if (this.deps.projects.spent !== undefined) {
      const { cost } = await this.deps.usage.totals({ projectId });
      await this.deps.projects.spent(projectId, cost);
    }
    const spent = await this.spent(project, workerId);
    const full = spent.find(s => s.used >= s.limit);
    if (full !== undefined) {
      if (await this.deps.projects.pauseForBudget(projectId)) {
        this.emit('budget.exceeded', full, projectId);
        await this.tell(project, 'budget_reached', 'Budget reached', full);
      }
      return;
    }
    const warnAt = this.settings?.warnAt ?? DEFAULT_WARN_AT;
    const near = spent.find(s => s.used >= s.limit * warnAt);
    if (near === undefined || project.budget?.warned === true) return;
    project.budget = { ...project.budget, warned: true };
    await this.deps.projects.save(projectId);
    this.emit('budget.warning', near, projectId);
    await this.tell(project, 'budget_warning', 'Budget running low', near);
  }

  private async tell(
    project: Project,
    template: 'budget_warning' | 'budget_reached',
    subject: string,
    spend: Spend
  ): Promise<void> {
    const name = project.name ?? project.id;
    const option = spend.scope.startsWith('worker')
      ? '--worker-tokens'
      : spend.scope.endsWith('cost')
        ? '--cost'
        : '--tokens';
    Logger.warn(`${subject}: project ${project.id}`, { ...spend });
    await notifyUser(this.deps.messages, {
      notify: {
        kind: 'budgets',
        text:
          template === 'budget_reached'
            ? `The budget of ${name} ran out`
            : `The budget of ${name} is running low`,
      },
      subject: `${subject}: ${name}`,
      markdown:
        this.templates.render(template, {
          projectName: name,
          projectId: project.id,
          spent: describe(spend),
          option,
        }) +
        (project.kind === 'job' && template === 'budget_reached'
          ? `\n\nIt is a small job. If it is more work than that, make it a project with a team: \`ai-office job to-project ${project.id}\`.`
          : ''),
      projectId: project.id,
      metadata: {
        projectId: project.id,
        budget: spend.scope,
        // Not for a warning: the doctor names the limit that ran out
        ...(template === 'budget_reached' ? { budgetReached: true } : {}),
        ...(project.kind === 'job' && template === 'budget_reached'
          ? { jobStopped: project.id }
          : {}),
      },
    });
  }

  /**
   * A cost budget can't count a call without pricing: tell the user once
   * per backend model (and not again within a day, across restarts).
   */
  private async warnUnpriced(call: UsageRecord): Promise<void> {
    const key = `${call.backend}\u0000${call.model}`;
    if (this.unpriced.has(key)) return;
    const project =
      call.projectId === undefined
        ? undefined
        : this.deps.projects.get(call.projectId);
    const costLimited =
      this.settings?.daily?.cost !== undefined ||
      (project !== undefined && this.limit(project).cost !== undefined);
    if (!costLimited) return;
    this.unpriced.add(key);
    Logger.warn('A cost budget is set, but a model has no pricing', {
      backend: call.backend,
      model: call.model,
    });
    const dayAgo = new Date(this.now().getTime() - 86_400_000).toISOString();
    await notifyUserOnce(
      this.deps.messages,
      {
        notify: {
          kind: 'other',
          text: 'A model has no price, so cost budgets do not count it',
        },
        subject: `No pricing for ${call.model} on ${call.backend}`,
        markdown:
          `Calls to model ${call.model} on backend ${call.backend} have no ` +
          'estimated cost, so cost budgets do not count them (token budgets ' +
          'still do). Add `pricing` for this model to the backend in ' +
          'backends.yaml.',
        metadata: {
          pricing: 'missing',
          backend: call.backend,
          model: call.model,
        },
      },
      dayAgo
    );
  }

  private cost(call: UsageRecord): number | undefined {
    const price = this.deps.pricing?.(call.backend, call.model);
    if (price === undefined) return undefined;
    const requests = call.requests ?? [];
    // What the call reports beyond its requests, as when they said nothing
    const rest = (of: (tokens: RequestTokens) => number) =>
      Math.max(0, of(call) - requests.reduce((sum, r) => sum + of(r), 0));
    const others: RequestTokens = {
      inputTokens: rest(t => t.inputTokens),
      outputTokens: rest(t => t.outputTokens),
      cachedTokens: rest(t => t.cachedTokens),
      cacheWriteTokens: rest(t => t.cacheWriteTokens ?? 0),
    };
    return [...requests, others].reduce(
      (sum, tokens) => sum + costOf(tokens, price),
      0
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

/** What one request costs, by its own size. */
function costOf(tokens: RequestTokens, pricing: ModelPricing): number {
  const long = pricing.long_prompt;
  const price =
    long !== undefined && tokens.inputTokens > long.over_tokens
      ? long
      : pricing;
  // The input tokens include those read from and written to the cache
  const read = tokens.cachedTokens;
  const written = tokens.cacheWriteTokens ?? 0;
  const fresh = Math.max(0, tokens.inputTokens - read - written);
  return (
    (fresh * price.input_per_mtok +
      read * (price.cache_read_per_mtok ?? price.input_per_mtok) +
      written * (price.cache_write_per_mtok ?? price.input_per_mtok) +
      tokens.outputTokens * price.output_per_mtok) /
    1_000_000
  );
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

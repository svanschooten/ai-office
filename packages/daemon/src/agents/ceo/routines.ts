/**
 * Routines (ADR-032): the office starts a small job or a project at set times.
 * The user approved it once, so a run gets its team and plan approved by
 * itself; its questions still go to the user. One run at a time: what is due
 * is looked at with a timer, and at once when a project changes.
 */
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import * as path from 'path';
import { trustedOfficeFiles } from '@svanschooten/ai-office-core/config/office-files';
import {
  ConflictError,
  NotFoundError,
  UnprocessableError,
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { ProjectState } from '@svanschooten/ai-office-core/lifecycle';
import {
  MAX_ROUTINE_FAILURES,
  isTime,
  nextTime,
  type FolderSeen,
  type RoutineChanges,
  type RoutinePlan,
  type RoutineRun,
  type RoutineService,
  type RoutineView,
  type RunOutcome,
  type Schedule,
} from '@svanschooten/ai-office-core/routines';
import { nonEmpty } from '@svanschooten/ai-office-core/text';
import type { Project } from '@svanschooten/ai-office-core/types';
import { emitSafely } from '../../runtime/event-bus';
import { notifyUser, resolveNotices } from '../../runtime/user-notices';
import type { RoutineRecord } from '../../store/repositories/routines';
import { FINAL_PROJECT_STATES, type CeoContext } from './context';
import type { SmallJobs } from './jobs';
import type { ProjectLifecycle } from './projects';

const LOOK_EVERY_MS = 15_000;
/** The most an office can have. */
const MAX_ROUTINES = 100;

/** How a run ended, from the state of what it made. */
const OUTCOMES: Partial<Record<ProjectState, RunOutcome>> = {
  completed: 'completed',
  // Its end was seen before, unless that and this came at once
  archived: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
};

export class Routines implements RoutineService {
  private timer: NodeJS.Timeout | undefined;
  /** One thing at a time, so nothing starts twice. */
  private queue: Promise<unknown> = Promise.resolve();
  /** A look that waits for its turn sees what changed until then. */
  private looking = false;
  private closed = false;
  /** What couldn't be approved, so it is the user's: by project, the state. */
  private readonly left = new Map<string, ProjectState>();

  constructor(
    private readonly ctx: CeoContext,
    private readonly projects: ProjectLifecycle,
    private readonly jobs: Pick<SmallJobs, 'start' | 'hireFor'>,
    private readonly now: () => Date = () => new Date()
  ) {}

  private get repo() {
    return this.ctx.office.getDatabase().routines;
  }

  /** Look now, which does what was missed, and from then on. */
  start(): void {
    this.timer = setInterval(() => void this.look(), LOOK_EVERY_MS);
    this.timer.unref();
    void this.look();
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    await this.queue.catch(() => undefined);
  }

  /** Something of a project changed: a run may be done, or need approval. */
  projectChanged(): void {
    if (this.timer !== undefined) void this.look();
  }

  /** See how the runs are, and start what is due. */
  look(): Promise<void> {
    if (this.looking) return this.queue.then(() => undefined);
    this.looking = true;
    return this.inTurn(async () => {
      this.looking = false;
      if (this.closed || !this.ctx.isActive || this.ctx.isStopping) return;
      const routines = await this.repo.list();
      if (routines.length === 0) return;
      for (const run of await this.repo.running()) {
        const routine = routines.find(r => r.id === run.routineId);
        if (routine === undefined) continue;
        await this.follow(routine, run).catch(this.log(routine));
      }
      for (const routine of routines) {
        await this.startDue(routine).catch(this.log(routine));
      }
    }).catch((error: unknown) => {
      Logger.error('Could not look at the routines', {
        error: errorMessage(error),
      });
    });
  }

  private inTurn<T>(step: () => Promise<T>): Promise<T> {
    const run = this.queue.then(step);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private readonly log = (routine: RoutineRecord) => (error: unknown) => {
    Logger.error(`Routine ${routine.id} could not go on`, {
      error: errorMessage(error),
    });
  };

  /** Projects whose team and plan are approved here, not by the user. */
  async approving(): Promise<ReadonlySet<string>> {
    const kinds = new Map((await this.repo.list()).map(r => [r.id, r.kind]));
    const ids = (await this.repo.running())
      .filter(run => kinds.get(run.routineId) === 'project')
      .map(run => run.projectId)
      .filter(id => id !== undefined)
      .filter(id => {
        const left = this.left.get(id);
        return (
          left === undefined || left !== this.ctx.office.getProject(id)?.status
        );
      });
    return new Set(ids);
  }

  // What the user does

  async list(): Promise<RoutineView[]> {
    return Promise.all((await this.repo.list()).map(r => this.view(r)));
  }

  async get(id: string): Promise<RoutineView> {
    return this.view(await this.find(id));
  }

  async runs(id: string): Promise<RoutineRun[]> {
    const runs = await this.repo.runs((await this.find(id)).id);
    return Promise.all(runs.map(run => this.counted(run)));
  }

  add(plan: RoutinePlan, seen: FolderSeen = {}): Promise<RoutineView> {
    return this.inTurn(async () => {
      this.ctx.requireRunning();
      if ((await this.repo.list()).length >= MAX_ROUTINES) {
        throw new ConflictError(
          `An office can have ${MAX_ROUTINES} routines at most`
        );
      }
      const checked = await this.checked(plan);
      const routine = await this.repo.add({
        ...checked,
        status: 'on',
        failures: 0,
        nextAt: this.next(checked.schedule),
        officeFiles: this.seenFiles(checked.rootDirectory, seen),
        createdAt: this.now().toISOString(),
      });
      this.record(routine, 'added');
      return this.view(routine);
    });
  }

  edit(
    id: string,
    changes: RoutineChanges,
    seen: FolderSeen = {}
  ): Promise<RoutineView> {
    return this.inTurn(async () => {
      const routine = await this.find(id);
      const given = named(changes) as Partial<RoutinePlan>;
      // A limit that isn't named stays, as with the budget of a project
      if (given.budget !== undefined) {
        const budget = { ...routine.budget, ...named(given.budget) };
        const none = Object.values(budget).every(limit => limit === undefined);
        given.budget = none ? undefined : budget;
      }
      const checked = await this.checked({ ...routine, ...given });
      Object.assign(routine, checked);
      if (
        given.rootDirectory !== undefined ||
        seen.acceptOfficeFiles === true
      ) {
        routine.officeFiles = this.seenFiles(routine.rootDirectory, seen);
      }
      if (given.schedule !== undefined && routine.status === 'on') {
        routine.nextAt = this.next(routine.schedule);
      }
      await this.repo.save(routine);
      this.record(routine, 'changed');
      return this.view(routine);
    });
  }

  pause(id: string): Promise<RoutineView> {
    return this.inTurn(async () => {
      const routine = await this.find(id);
      if (routine.status === 'paused') {
        throw new ConflictError(`Routine ${routine.id} is paused already`);
      }
      Object.assign(routine, { status: 'paused', nextAt: undefined });
      await this.repo.save(routine);
      await this.settled(routine);
      this.record(routine, 'paused');
      return this.view(routine);
    });
  }

  resume(id: string, seen: FolderSeen = {}): Promise<RoutineView> {
    return this.inTurn(async () => {
      const routine = await this.find(id);
      if (routine.status === 'on') {
        throw new ConflictError(`Routine ${routine.id} is on already`);
      }
      this.acceptNow(routine, seen);
      Object.assign(routine, {
        status: 'on',
        failures: 0,
        nextAt: this.next(routine.schedule),
      });
      await this.repo.save(routine);
      await this.settled(routine);
      this.record(routine, 'resumed');
      return this.view(routine);
    });
  }

  run(id: string, seen: FolderSeen = {}): Promise<RoutineRun> {
    return this.inTurn(async () => {
      this.ctx.requireRunning();
      const routine = await this.find(id);
      const busy = await this.atWork(routine);
      if (busy !== undefined) {
        throw new ConflictError(
          `The last run of ${routine.id} isn't done: ${busy.name ?? busy.id} (${busy.id}) is ${busy.status}. Wait for it, or cancel it first.`
        );
      }
      this.acceptNow(routine, seen);
      await this.repo.save(routine);
      const run = await this.begin(routine, undefined);
      if (run.outcome === 'failed') {
        throw new UnprocessableError(run.note ?? 'It could not be started');
      }
      return run;
    });
  }

  remove(id: string): Promise<void> {
    return this.inTurn(async () => {
      const routine = await this.find(id);
      await this.repo.remove(routine.id);
      await this.settled(routine);
      this.record(routine, 'removed');
    });
  }

  // What the office does

  /** Start one whose time has come, or say why not. Missed times are one. */
  private async startDue(routine: RoutineRecord): Promise<void> {
    const { nextAt, status } = routine;
    if (status !== 'on' || nextAt === undefined) return;
    if (Date.parse(nextAt) > this.now().getTime()) return;
    const busy = await this.atWork(routine);
    // Others in its folder, another routine say: it stays due until they are
    // done
    if (
      busy === undefined &&
      this.projects.atWorkIn(routine.rootDirectory) !== undefined
    ) {
      return;
    }
    // Moved on first: whatever happens now, it doesn't happen again
    routine.nextAt = this.next(routine.schedule);
    await this.repo.save(routine);
    if (busy === undefined) {
      await this.begin(routine, nextAt);
      return;
    }
    const waits = await this.waitsForUser(busy);
    const name = busy.name ?? busy.id;
    await this.newRun(routine, nextAt, {
      outcome: 'skipped',
      endedAt: this.now().toISOString(),
      note: waits
        ? `The run before it, ${name}, waits for you`
        : `The run before it, ${name}, was still at work`,
    });
    // Work that takes long is no failure
    if (waits) {
      await this.wentWrong(
        routine,
        `The run before it, "${name}", waits for you, so nothing was started. Answer it, resume it or cancel it: \`ai-office project show ${busy.id}\`.`,
        busy.id
      );
    }
  }

  /** Never throws for what can't be started: that is how the run went. */
  private async begin(
    routine: RoutineRecord,
    dueAt: string | undefined
  ): Promise<RoutineRun> {
    const last = (await this.repo.runs(routine.id, 1))[0];
    // Written down first, so a crash can't start it twice
    const run = await this.newRun(routine, dueAt, { outcome: 'running' });
    try {
      if (last !== undefined) await this.putAway(routine);
      const project = await this.make(routine, run);
      run.projectId = project.id;
      await this.repo.saveRun(run);
      this.recordRun(run);
    } catch (error) {
      await this.end(routine, run, 'failed', errorMessage(error));
    }
    return run;
  }

  /**
   * The runs before are archived: a folder has one project, and a list with
   * one of every day is of no use. Their files, messages and history stay.
   */
  private async putAway(routine: RoutineRecord): Promise<void> {
    for (const { projectId } of await this.repo.runs(routine.id)) {
      const project =
        projectId === undefined
          ? undefined
          : this.ctx.office.getProject(projectId);
      if (project === undefined || project.status === 'archived') continue;
      await this.projects.archiveProject(project.id);
    }
  }

  private async make(
    routine: RoutineRecord,
    { number }: RoutineRun
  ): Promise<Project> {
    const { rootDirectory, kind, position, backend, model, budget } = routine;
    const { connections, web, textRule } = routine;
    const day = this.now();
    const params = {
      name: `${routine.name}, ${dateOf(day)}`,
      description: `${routine.description}\n\nThis is run ${number} of the routine "${routine.name}", on ${day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.${number === 1 ? '' : ' What earlier runs made may be in the folder.'}`,
      rootDirectory,
      // Only what the user has seen; when it changed since, it is refused
      acceptOfficeFiles: fingerprint(rootDirectory) === routine.officeFiles,
      connections,
      web,
      textRule,
    };
    if (kind === 'job') {
      return this.jobs.start({ ...params, position, backend, model, budget });
    }
    const { projectId } = await this.projects.submitProject(params);
    const project = this.ctx.office.getProject(projectId)!;
    if (budget !== undefined) await this.projects.applyBudget(project, budget);
    return project;
  }

  /** See how a run is that isn't over, and approve what the user already did. */
  private async follow(routine: RoutineRecord, run: RoutineRun): Promise<void> {
    if (run.projectId === undefined) {
      await this.end(
        routine,
        run,
        'failed',
        'The office stopped while it was being started. What it had made, if anything, is in the list of projects.'
      );
      return;
    }
    const project = this.ctx.office.getProject(run.projectId);
    if (project === undefined) {
      await this.end(routine, run, 'cancelled', 'You deleted it');
      return;
    }
    if (FINAL_PROJECT_STATES.includes(project.status)) {
      this.left.delete(project.id);
      const outcome = OUTCOMES[project.status] ?? 'failed';
      await this.end(
        routine,
        run,
        outcome,
        outcome === 'failed'
          ? 'It failed: see its messages for the reason'
          : undefined
      );
      return;
    }
    // A small job that the user made a project is theirs from then on
    if (routine.kind !== 'project') return;
    const { id, status } = project;
    if (status !== 'proposed' && status !== 'awaiting_plan_approval') return;
    if (this.left.get(id) === status) return;
    try {
      if (status === 'proposed') {
        await this.ctx.hiring.approveTeam(project.teamId ?? '');
      } else {
        await this.projects.approveProjectPlan(id);
      }
    } catch (error) {
      // It may have moved on by itself
      if (this.ctx.office.getProject(id)?.status !== status) return;
      this.left.set(id, status);
      const what = status === 'proposed' ? 'team' : 'plan';
      await notifyUser(this.ctx.office.getDatabase().messages, {
        notify: {
          kind: 'approvals',
          text: `The ${what} of ${project.name ?? id} needs you`,
        },
        subject: `The ${what} of a routine could not be approved`,
        markdown: `The office approves the ${what} of what routine ${routine.id} starts, but couldn't this time: ${errorMessage(error)}\n\nLook at it, then approve or cancel it yourself: \`ai-office project show ${id}\`.`,
        projectId: id,
        metadata: { projectId: id, routine: routine.id },
      });
    }
  }

  private async end(
    routine: RoutineRecord,
    run: RoutineRun,
    outcome: RunOutcome,
    note?: string
  ): Promise<void> {
    Object.assign(run, await this.counted(run), {
      outcome,
      note,
      endedAt: this.now().toISOString(),
    });
    await this.repo.saveRun(run);
    this.recordRun(run);
    if (outcome === 'completed') {
      routine.failures = 0;
      await this.repo.save(routine);
      await this.settled(routine);
    } else if (
      outcome === 'failed' &&
      // Whoever started it by hand is told at once that it couldn't start
      (run.dueAt !== undefined || run.projectId !== undefined)
    ) {
      await this.wentWrong(
        routine,
        `Run ${run.number} went wrong: ${note ?? 'the reason is not known'}`,
        run.projectId
      );
    }
  }

  /** Count it, stop the routine after so many in a row, and tell the user. */
  private async wentWrong(
    routine: RoutineRecord,
    why: string,
    projectId: string | undefined
  ): Promise<void> {
    routine.failures += 1;
    const stops =
      routine.status === 'on' && routine.failures >= MAX_ROUTINE_FAILURES;
    if (stops) Object.assign(routine, { status: 'stopped', nextAt: undefined });
    await this.repo.save(routine);
    if (stops) this.record(routine, 'stopped');
    await this.settled(routine);
    const { id, name } = routine;
    await notifyUser(this.ctx.office.getDatabase().messages, {
      notify: {
        kind: 'problems',
        text: stops
          ? `Routine ${name} stopped`
          : `Routine ${name} could not do its work`,
      },
      subject: stops
        ? `Routine ${name} stopped`
        : `Routine ${name} could not do its work`,
      markdown: `${why}\n\n${
        stops
          ? `That was ${MAX_ROUTINE_FAILURES} times in a row, so it doesn't start any more. Have it go on with \`ai-office routine resume ${id}\`.`
          : routine.nextAt === undefined
            ? `See its runs with \`ai-office routine show ${id}\`.`
            : `It tries again at its next time. After ${MAX_ROUTINE_FAILURES} in a row it stops. Start it before that with \`ai-office routine run ${id}\`.`
      }`,
      projectId,
      metadata: { routineTrouble: id },
    });
  }

  /** What was told of it is over. */
  private async settled({ id }: RoutineRecord): Promise<void> {
    const { messages } = this.ctx.office.getDatabase();
    await resolveNotices(messages, 'routineTrouble', id);
  }

  /** What a run made that isn't done, also when it goes on after a change. */
  private async atWork({ id }: RoutineRecord): Promise<Project | undefined> {
    for (const { projectId } of await this.repo.runs(id)) {
      const project =
        projectId === undefined
          ? undefined
          : this.ctx.office.getProject(projectId);
      if (
        project !== undefined &&
        !FINAL_PROJECT_STATES.includes(project.status)
      ) {
        return project;
      }
    }
    return undefined;
  }

  private async waitsForUser({ id, status }: Project): Promise<boolean> {
    if (status === 'paused' || this.left.get(id) === status) return true;
    if (await this.ctx.board.checkpoints.onlyWaits(id)) return true;
    const inbox = await this.ctx.office.getDatabase().getInbox();
    return inbox.some(
      m =>
        m.projectId === id &&
        (m.status === 'awaiting_user' ||
          (m.status === 'pending' &&
            (m.intent === 'escalation' ||
              m.metadata?.['jobStopped'] !== undefined)))
    );
  }

  private async newRun(
    { id }: RoutineRecord,
    dueAt: string | undefined,
    more: Pick<RoutineRun, 'outcome' | 'endedAt' | 'note'>
  ): Promise<RoutineRun> {
    const last = (await this.repo.runs(id, 1))[0];
    const run: RoutineRun = {
      number: (last?.number ?? 0) + 1,
      routineId: id,
      dueAt,
      startedAt: this.now().toISOString(),
      tokens: 0,
      cost: 0,
      ...more,
    };
    await this.repo.saveRun(run);
    if (run.outcome !== 'running') this.recordRun(run);
    return run;
  }

  /** With what it used: that can go up after it ended, as with a change. */
  private async counted(run: RoutineRun): Promise<RoutineRun> {
    if (
      run.projectId === undefined ||
      this.ctx.office.getProject(run.projectId) === undefined
    ) {
      return run;
    }
    const used = await this.ctx.office
      .getDatabase()
      .usage.totals({ projectId: run.projectId });
    return {
      ...run,
      tokens: used.inputTokens + used.outputTokens,
      cost: used.cost,
    };
  }

  private async view({
    officeFiles: _,
    ...routine
  }: RoutineRecord): Promise<RoutineView> {
    const [last] = await this.repo.runs(routine.id, 1);
    return {
      ...routine,
      lastRun: last === undefined ? undefined : await this.counted(last),
    };
  }

  private async find(id: string): Promise<RoutineRecord> {
    const wanted = id.trim().toUpperCase();
    const found = (await this.repo.list()).find(r => r.id === wanted);
    if (found === undefined) throw new NotFoundError('Routine', id);
    return found;
  }

  private next(schedule: Schedule): string {
    return nextTime(schedule, this.now()).toISOString();
  }

  /** What is in its folder is accepted again when the user has seen it. */
  private acceptNow(routine: RoutineRecord, seen: FolderSeen): void {
    const { rootDirectory, officeFiles } = routine;
    if (fingerprint(rootDirectory) === officeFiles) return;
    routine.officeFiles = this.seenFiles(rootDirectory, seen);
  }

  private seenFiles(folder: string, seen: FolderSeen): string {
    this.projects.requireSeen(folder, seen.acceptOfficeFiles);
    return fingerprint(folder);
  }

  /** The plan with its texts trimmed, or why it can't be. */
  private async checked(plan: RoutinePlan): Promise<RoutinePlan> {
    const need = (field: 'name' | 'description', what: string) => {
      const text = nonEmpty(plan[field].trim());
      if (text === undefined) throw new ValidationError(field, what);
      return text;
    };
    const { kind, schedule, budget, position, backend, model } = plan;
    const { at, weekdays, monthDays } = schedule;
    if (at.length === 0 || !at.every(isTime)) {
      throw new ValidationError('schedule', 'needs times such as 08:00');
    }
    if (weekdays !== undefined && monthDays !== undefined) {
      throw new ValidationError(
        'schedule',
        'can name days of the week or of the month, not both'
      );
    }
    if (weekdays?.length === 0 || monthDays?.length === 0) {
      throw new ValidationError('schedule', 'names no day');
    }
    if (kind === 'project') {
      if (budget?.tokens === undefined && budget?.cost === undefined) {
        throw new ValidationError(
          'budget',
          'is needed for a project, in tokens or cost: you approve it once, and nobody looks at what a run uses'
        );
      }
      if ([position, backend, model].some(v => v !== undefined)) {
        throw new ValidationError(
          'position',
          'is only for a small job, as are the backend and the model: the CEO proposes the team of a project'
        );
      }
    }
    this.projects.requireFolder(plan.rootDirectory);
    await this.projects.requireOutside(plan.rootDirectory, plan);
    const textRule = plan.textRule ?? this.ctx.globalConfig.privacy.text_rule;
    if (kind === 'job') this.jobs.hireFor({ ...plan, textRule });
    else this.ctx.requireCeoMayRead(textRule);
    return {
      kind,
      name: need('name', 'must have a word'),
      description: need('description', 'must say what to do'),
      rootDirectory: plan.rootDirectory,
      schedule,
      budget,
      position,
      backend,
      model,
      connections:
        plan.connections?.length === 0 ? undefined : plan.connections,
      // On is what goes without it
      web: plan.web === false ? false : undefined,
      textRule: plan.textRule,
    };
  }

  private record(
    { id, name }: RoutineRecord,
    what: 'added' | 'changed' | 'paused' | 'resumed' | 'removed' | 'stopped'
  ): void {
    emitSafely(this.ctx.events, {
      type: 'routine.changed',
      actor: what === 'stopped' ? 'system' : 'user',
      data: { routine: id, name, what },
    });
  }

  private recordRun({
    routineId,
    number,
    outcome,
    projectId,
    note,
  }: RoutineRun) {
    emitSafely(this.ctx.events, {
      type: 'routine.run',
      actor: 'system',
      projectId,
      data: { routine: routineId, run: number, outcome, note },
    });
  }
}

/** What is named, with null as nothing. */
const named = (changes: object): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(changes)
      .filter(([, value]) => value !== undefined)
      .map(([field, value]) => [field, value ?? undefined])
  );

const dateOf = (day: Date) =>
  [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map(n => String(n).padStart(2, '0'))
    .join('-');

/** What the office would follow in a folder, to see that it is still that. */
function fingerprint(folder: string): string {
  const hash = createHash('sha256');
  for (const file of trustedOfficeFiles(folder)) {
    hash.update(`${file.path}\0`);
    try {
      const content = readFileSync(path.join(folder, file.path));
      hash.update(createHash('sha256').update(content).digest());
    } catch (error) {
      hash.update((error as NodeJS.ErrnoException).code ?? 'unreadable');
    }
  }
  return hash.digest('hex');
}

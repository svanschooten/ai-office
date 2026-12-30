/**
 * Checkpoints (ADR-030): moments in a project that the user wants to look at
 * before the work goes on. The office holds the tasks behind one; no model
 * has to remember to wait.
 */
import { ValidationError } from './errors';
import type { ProjectId } from './types';

/** What there is to pick from, next to one in the user's own words. */
export const CHECKPOINT_KINDS = [
  'own',
  'design',
  /** Comes again after each answer. */
  'milestones',
  /** Before the project counts as completed. */
  'result',
  /** An amount of money, counted by the office. */
  'cost',
] as const;
export type CheckpointKind = (typeof CHECKPOINT_KINDS)[number];

export const CHECKPOINT_STATUSES = [
  /** By the plan: it counts from when the user approves that. */
  'proposed',
  /** Nobody said yet which tasks it is for. */
  'open',
  /** Its tasks are known, and not all finished. */
  'placed',
  /** It was reached, and waits for the user. */
  'waiting',
  /** The user approved it, or was told of it. */
  'passed',
] as const;
export type CheckpointStatus = (typeof CHECKPOINT_STATUSES)[number];

/** The words the office fills in for the user. */
export const CHECKPOINT_TEXTS: Record<
  Exclude<CheckpointKind, 'own' | 'cost'>,
  string
> = {
  design: 'The design is ready, before anything is built on it',
  milestones: 'Every milestone',
  result: 'The final result, before the project is completed',
};

export interface Checkpoint {
  /** `C1`, `C2`, … within its project. */
  id: string;
  projectId: ProjectId;
  kind: CheckpointKind;
  /** When it comes, in words. */
  text: string;
  /** In US dollars; only of the kind `cost`. */
  amount?: number | undefined;
  /** Whether the work waits for the user; if not, it only notifies. */
  approval: boolean;
  /** Why the project manager proposed it, in its words. */
  reason?: string | undefined;
  status: CheckpointStatus;
  /** The tasks that must be finished for it. */
  after: string[];
  /** Tasks that may go on while it isn't answered. */
  meanwhile: string[];
  /**
   * The user added it while the work ran, so it goes before the others until
   * the manager says that it comes after one of them.
   */
  early?: boolean | undefined;
  /** The one that the manager says it comes after. */
  comesAfter?: string | undefined;
  /** How often it was reached and answered; for `milestones`. */
  rounds: number;
  /** The save point made when it was reached. */
  savePoint?: string | undefined;
  /** That of the checkpoint before it, to compare with; else the first one. */
  since?: string | undefined;
  createdAt: string;
  reachedAt?: string | undefined;
  answeredAt?: string | undefined;
}

/** As the clients see it, with what it means for the board just now. */
export interface CheckpointView extends Omit<Checkpoint, 'early'> {
  /** The tasks that came along, as those it is for build on them. */
  needs: string[];
  /** The unfinished tasks that can't start because of it. */
  holds: string[];
  /** Those it is for that were cancelled. */
  cancelled: string[];
}

export interface NewCheckpoint {
  kind: CheckpointKind;
  /** Only for `own`. */
  text?: string | undefined;
  /** Only for `cost`. */
  amount?: number | undefined;
  /** Yes when unset. */
  approval?: boolean | undefined;
}

export interface CheckpointChanges {
  /** Only for `own`. */
  text?: string | undefined;
  /** Only for `cost`. */
  amount?: number | undefined;
  approval?: boolean | undefined;
  after?: string[] | undefined;
  meanwhile?: string[] | undefined;
}

/** What the user does with them; an agent can only say where one is. */
export interface CheckpointService {
  list(projectId: ProjectId): Promise<CheckpointView[]>;
  add(projectId: ProjectId, input: NewCheckpoint): Promise<CheckpointView>;
  edit(
    projectId: ProjectId,
    id: string,
    changes: CheckpointChanges
  ): Promise<CheckpointView>;
  drop(projectId: ProjectId, id: string): Promise<void>;
  /** `reachedAt` is that of what the user saw: one reached again is refused. */
  approve(
    projectId: ProjectId,
    id: string,
    reachedAt?: string
  ): Promise<CheckpointView>;
  askForChange(
    projectId: ProjectId,
    id: string,
    change: string,
    reachedAt?: string
  ): Promise<{ checkpoint: CheckpointView; taskId: string }>;
  /** The project is paused; the checkpoint stays unanswered. */
  stop(
    projectId: ProjectId,
    id: string,
    reachedAt?: string
  ): Promise<CheckpointView>;
}

export interface ProposedCheckpoint {
  /** As `checkpointOf` reads it. */
  when: string;
  reason: string;
}

/**
 * What somebody wrote for when one comes: `design`, `milestones`, `result`,
 * `cost=5`, or else it is in their own words.
 */
export function checkpointOf(when: string): NewCheckpoint {
  const said = when.replace(/\s+/g, ' ').trim();
  const word = said.toLowerCase();
  if (word === 'design' || word === 'milestones' || word === 'result') {
    return { kind: word };
  }
  const cost = /^cost\s*=\s*\$?(.*)$/.exec(word);
  if (cost !== null) {
    const amount = Number(cost[1]);
    if (!(amount > 0) || !Number.isFinite(amount)) {
      throw new ValidationError('when', 'must say how many dollars: cost=5');
    }
    return { kind: 'cost', amount };
  }
  if (said === '') throw new ValidationError('when', 'must say when it comes');
  return { kind: 'own', text: said };
}

/** What a manager, and the office around it, needs of them. */
export interface CheckpointPlacer {
  /** How many the plan may propose; 0 for a project that has its plan. */
  mayPropose(projectId: ProjectId): number;
  /** Propose them with the plan, in place of those it proposed before. */
  propose(
    actor: { workerId: string; projectId: ProjectId },
    proposed: readonly ProposedCheckpoint[]
  ): Promise<CheckpointView[]>;
  /**
   * Say which tasks one is for, and which may go on meanwhile; or that it
   * comes after another, for one that was added while the work ran.
   */
  place(
    actor: { workerId: string; projectId: ProjectId },
    id: string,
    after: readonly string[],
    meanwhile: readonly string[],
    comesAfter?: string
  ): Promise<CheckpointView>;
  /** Whether there is one to place. */
  toPlace(projectId: ProjectId): Promise<boolean>;
  /** What to tell a manager that leaves tasks waiting by not placing one. */
  overdue(projectId: ProjectId): Promise<string | undefined>;
  /** What a manager has to know of a task it made; empty for nothing. */
  noteOn(projectId: ProjectId, taskId: string): Promise<string>;
}

/** Said by its tasks: `milestones` by those of one milestone at a time. */
export const isPlaced = (kind: CheckpointKind): boolean =>
  kind === 'own' || kind === 'design' || kind === 'milestones';

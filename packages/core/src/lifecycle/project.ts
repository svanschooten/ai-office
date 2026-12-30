import { Machine, defineMachine, transition } from './machine';

export type ProjectState =
  | 'draft'
  | 'analyzing'
  | 'proposed'
  | 'staffing'
  | 'planning'
  | 'awaiting_plan_approval'
  | 'executing'
  | 'completed'
  | 'archived'
  | 'paused'
  | 'failed'
  | 'cancelled';

export type ProjectEvent =
  | 'submit'
  | 'reevaluate'
  | 'analyzed'
  | 'approve_team'
  | 'team_ready'
  | 'start_job'
  | 'to_project'
  | 'to_job'
  | 'plan_submitted'
  | 'approve_plan'
  | 'reject_plan'
  | 'complete'
  | 'change'
  | 'archive'
  | 'pause'
  | 'resume'
  | 'fail'
  | 'cancel';

/** States in which work is under way, and so can be paused. */
export const ACTIVE_PROJECT_STATES = [
  'analyzing',
  'proposed',
  'staffing',
  'planning',
  'awaiting_plan_approval',
  'executing',
] as const satisfies readonly ProjectState[];

/** States in which a project has workers, in the order it goes through them. */
export const TEAM_PROJECT_STATES: readonly ProjectState[] = [
  'staffing',
  'planning',
  'awaiting_plan_approval',
  'executing',
];

/** Events open to every active state: pause, fail and cancel. */
function fromActive(
  next: Partial<Record<ProjectEvent, ProjectState>>
): Partial<Record<ProjectEvent, ProjectState>> {
  return { ...next, pause: 'paused', fail: 'failed', cancel: 'cancelled' };
}

/**
 * `resume` is not in the table: it returns to the state the project was in
 * when it was paused, which only the project knows (`pausedFrom`).
 */
export const PROJECT_MACHINE: Machine<ProjectState, ProjectEvent> =
  defineMachine<ProjectState, ProjectEvent>('project', {
    draft: { submit: 'analyzing', cancel: 'cancelled' },
    analyzing: fromActive({ analyzed: 'proposed' }),
    proposed: fromActive({
      reevaluate: 'analyzing',
      approve_team: 'staffing',
      // One worker does it, without the team
      to_job: 'staffing',
    }),
    // A small job has no plan: its one worker starts at once
    staffing: fromActive({ team_ready: 'planning', start_job: 'executing' }),
    planning: fromActive({
      plan_submitted: 'awaiting_plan_approval',
    }),
    awaiting_plan_approval: fromActive({
      approve_plan: 'executing',
      reject_plan: 'planning',
    }),
    // A small job that is too large becomes a project
    executing: fromActive({ complete: 'completed', to_project: 'analyzing' }),
    // The user asks for a change: the team goes on
    completed: { change: 'executing', archive: 'archived' },
    archived: {},
    // `resume` is resolved by `resumeTarget`
    paused: { fail: 'failed', cancel: 'cancelled', to_project: 'analyzing' },
    failed: { reevaluate: 'analyzing', archive: 'archived' },
    cancelled: { archive: 'archived' },
  });

/** Where a paused project goes on `resume`: the state it was paused from. */
function resumeTarget(pausedFrom: ProjectState | undefined): ProjectState {
  return pausedFrom !== undefined &&
    (ACTIVE_PROJECT_STATES as readonly string[]).includes(pausedFrom)
    ? pausedFrom
    : 'analyzing';
}

/**
 * The state after `event`. `pausedFrom` is the state the project was paused
 * from; it is needed for `resume`.
 */
export function nextProjectState(
  from: ProjectState,
  event: ProjectEvent,
  pausedFrom?: ProjectState
): ProjectState {
  if (event === 'resume') {
    // A paused project goes back to where it was; others cannot resume
    return from === 'paused'
      ? resumeTarget(pausedFrom)
      : transition(PROJECT_MACHINE, from, event);
  }
  return transition(PROJECT_MACHINE, from, event);
}

/**
 * States a project is done in. A failed one can still be re-evaluated, and a
 * completed one goes on when the user asks for a change.
 */
export const ENDED_PROJECT_STATES: readonly ProjectState[] = [
  'completed',
  'cancelled',
  'archived',
];

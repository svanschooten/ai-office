import type { ProjectStatus } from '@svanschooten/ai-office-core/types';

/**
 * Closing the project waits for an approved plan. The board's other tools
 * stay: a manager assigns tasks and fixes or drops them while it plans, and
 * again when the user sends the plan back.
 */
const BEFORE_APPROVAL = ['project_complete'];

/**
 * Tools a project manager has no use for in a phase. Every tool definition
 * goes into every step's prompt, and a small model also picks among them:
 * one it can't use yet only costs tokens and invites a wrong call. A phase
 * changes rarely, so the prompt's front stays the same from turn to turn,
 * where a backend can cache it.
 */
const UNUSED_IN: Partial<Record<ProjectStatus, readonly string[]>> = {
  staffing: BEFORE_APPROVAL,
  planning: BEFORE_APPROVAL,
  awaiting_plan_approval: BEFORE_APPROVAL,
  executing: ['submit_plan'],
};

/**
 * The tools a project manager is offered in its project's phase: all of
 * `tools` but the ones the phase has no use for. Undefined when it keeps all
 * of them. The tools for checkpoints come along only with one to place, or
 * where the plan may propose some.
 */
export function phaseTools(
  tools: readonly string[],
  status: ProjectStatus | undefined,
  /** Which of the tools for checkpoints it has a use for now. */
  checkpoints: { propose?: boolean; place?: boolean } = {}
): string[] | undefined {
  const unused = [
    ...(status === undefined ? [] : (UNUSED_IN[status] ?? [])),
    ...(checkpoints.propose === true ? [] : ['checkpoint_propose']),
    ...(checkpoints.place === true ? [] : ['checkpoint_place']),
  ];
  const kept = tools.filter(tool => !unused.includes(tool));
  return kept.length === tools.length ? undefined : kept;
}

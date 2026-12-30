/**
 * Position roles (ADR-016): every team has at least one project manager, and
 * the role, not the template's name, grants the manager's tools.
 */

export const POSITION_ROLES = ['worker', 'project_manager'] as const;
export type PositionRole = (typeof POSITION_ROLES)[number];

/** The template that fills the PM slots unless the user picks another. */
export const PM_TEMPLATE_ID = 'project-manager';

/** The template of a small job's worker unless the user picks another. */
export const JOB_TEMPLATE_ID = 'assistant';

/**
 * A position's role. Templates copied to a home folder before roles existed
 * name none, so the shipped project manager is recognised by its id.
 */
export function roleOf(
  position:
    { id?: string | undefined; role?: PositionRole | undefined } | undefined
): PositionRole {
  if (position?.role !== undefined) return position.role;
  return position?.id === PM_TEMPLATE_ID ? 'project_manager' : 'worker';
}

/** Whether a hired worker is a project manager. */
export function isProjectManager(worker: {
  position: string;
  role?: PositionRole | undefined;
}): boolean {
  return roleOf({ id: worker.position, role: worker.role }) !== 'worker';
}

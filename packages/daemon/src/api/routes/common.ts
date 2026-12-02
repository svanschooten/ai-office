import { z } from 'zod';
import type { Project } from '@ai-office/core/types';
import { NotFoundError } from '@ai-office/core/errors';
import type { ApiDeps } from './deps';

export const IdParams = z.strictObject({ id: z.string().min(1) });

/** The budget in a request: positive limits, at least one. */
export const BudgetBody = z
  .strictObject({
    tokens: z.number().int().positive().optional(),
    cost: z.number().positive().optional(),
    workerTokens: z.number().int().positive().optional(),
  })
  .refine(b => Object.keys(b).length > 0, 'names no limit');

/** The project, or a 404. */
export function requireProject(deps: ApiDeps, id: string): Project {
  const project = deps.ceo.getProject(id);
  if (project === undefined) throw new NotFoundError('Project', id);
  return project;
}

export const done = { success: true } as const;

/** What the user gives a project from outside (ADR-033). */
import { z } from 'zod';
import { CONNECTION_ID } from '@svanschooten/ai-office-core/connections';
import { TEXT_RULES } from '@svanschooten/ai-office-core/text-rule';

export const Grants = z
  .array(
    z.strictObject({
      connection: z.string().regex(CONNECTION_ID),
      /** All workers when left out; never the project manager. */
      positions: z.array(z.string().min(1).max(200)).min(1).max(50).optional(),
    })
  )
  .max(20);

/** The same when it starts. */
export const outside = {
  connections: Grants.optional(),
  /** False keeps its workers off the web, also from a sandbox. */
  web: z.boolean().optional(),
  /** Which models may get its text; `privacy.text_rule` when left out. */
  textRule: z.enum(TEXT_RULES).optional(),
};

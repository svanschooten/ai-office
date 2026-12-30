/** A completed project whose result the user accepts, or wants changed. */
import type { Project, Usage } from '@svanschooten/ai-office-contract';
import { cost, tokens } from './format';

/** Completed projects, those not accepted yet first, then the latest. */
export const resultsOf = (projects: readonly Project[]): Project[] =>
  projects
    .filter(p => p.status === 'completed')
    .sort((a, b) => Number(waits(b)) - Number(waits(a)) || b.updatedAt.localeCompare(a.updatedAt));

/** Nobody said yet that the result is as they want it. */
export const waits = (project: Pick<Project, 'status' | 'acceptedAt'>): boolean =>
  project.status === 'completed' && project.acceptedAt === undefined;

/** What the project cost so far. */
export const spentSoFar = ({ totals }: Usage): string =>
  `So far it cost ${cost(totals.cost)}, for ${tokens(totals.inputTokens + totals.outputTokens)} tokens.`;

/** What the change may use, when it gets nothing of its own. */
export const withoutMore = (usage: Usage | undefined): string =>
  usage?.budget?.limit.tokens === undefined && usage?.budget?.limit.cost === undefined
    ? 'Without a limit here, there is none to what the change may use.'
    : 'Without a limit here, the change may use what is left of the budget.';

/** A limit as typed: nothing when left empty, or what is wrong with it. */
export function limitOf(text: string, whole: boolean): { value?: number; problem?: string } {
  if (text.trim() === '') return {};
  // 20.000 can be twenty thousand to who types it, and twenty here
  if (whole && /[.,]/.test(text)) return { problem: 'give a whole number, without a point or comma.' };
  const value = Number(text);
  if (!(value > 0) || !Number.isFinite(value)) return { problem: `give a number above 0${whole ? '' : ', such as 0.5'}.` };
  if (whole && !Number.isSafeInteger(value)) return { problem: 'give a whole number.' };
  return { value };
}

/** Limits as they are typed. */
export interface TypedLimits {
  cost: string;
  tokens: string;
}

/** Those that were given, or what is wrong with one. */
export function limitsOf(typed: TypedLimits): { limits?: { cost?: number; tokens?: number }; problem?: string } {
  const cost = limitOf(typed.cost, false);
  const tokens = limitOf(typed.tokens, true);
  if (cost.problem !== undefined) return { problem: `Dollars: ${cost.problem}` };
  if (tokens.problem !== undefined) return { problem: `Tokens: ${tokens.problem}` };
  if (cost.value === undefined && tokens.value === undefined) return {};
  return {
    limits: {
      ...(cost.value === undefined ? {} : { cost: cost.value }),
      ...(tokens.value === undefined ? {} : { tokens: tokens.value }),
    },
  };
}

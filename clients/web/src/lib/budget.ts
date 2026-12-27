/** How near a project is to what it may spend. Pure. */
import type { Project, Usage } from '@svanschooten/ai-office-contract';
import { cost, tokens } from './format';

export type Spend = NonNullable<Usage['budget']>['spent'][number];
/** `none`: no limit counts against it. */
export type Level = 'none' | 'ok' | 'near' | 'full';

/** The share of a limit from which it is near, as the office has it unless told otherwise. */
const NEAR = 0.8;

export const shareOf = ({ used, limit }: Pick<Spend, 'used' | 'limit'>): number => (limit > 0 ? used / limit : 1);

export function levelOf(spend: Pick<Spend, 'used' | 'limit'>): Exclude<Level, 'none'> {
  const share = shareOf(spend);
  return share >= 1 ? 'full' : share >= NEAR ? 'near' : 'ok';
}

export const TONES: Record<Level, string> = { none: 'muted', ok: 'ok', near: 'warn', full: 'danger' };

/** The limit that runs out first. */
export const tightest = (spent: readonly Spend[]): Spend | undefined =>
  spent.reduce<Spend | undefined>((most, s) => (most === undefined || shareOf(s) > shareOf(most) ? s : most), undefined);

/** A project's level: near also once the office warned about it, which may be sooner. */
export function projectLevel(usage: Usage | undefined, project: Pick<Project, 'budget'>): Level {
  const spend = tightest(usage?.budget?.spent ?? []);
  if (spend === undefined) return 'none';
  const level = levelOf(spend);
  return level === 'ok' && project.budget?.warned === true ? 'near' : level;
}

/** An amount of what a limit counts: dollars or tokens. */
export const amount = (scope: string, n: number): string => (scope.endsWith('cost') ? cost(n) : tokens(n));

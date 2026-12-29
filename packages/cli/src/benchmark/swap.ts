/**
 * A swap: a base run again, in which one position has another model. The CEO
 * chooses the team, so the swap gets the team the base run had: without that,
 * two runs differ in more than the model.
 */
import {
  type BenchmarkResult,
  type BenchmarkRun,
  type BenchmarkTest,
  eraOf,
} from '@svanschooten/ai-office-core/benchmarks';
import type {
  ProposalOperation,
  TeamSlot,
} from '@svanschooten/ai-office-core/team-proposal';
import { TEST_NAMES } from './format';

/** What is wrong with what was asked, or can't be done here. */
export class Refused extends Error {}

export type Hired = NonNullable<BenchmarkRun['hired']>;

const MANAGER = 'project-manager';

/** A proposal's team, by position. */
export function hiredOf(slots: readonly TeamSlot[]): Hired {
  const counts = new Map<string, number>();
  for (const { template_id } of slots) {
    counts.set(template_id, (counts.get(template_id) ?? 0) + 1);
  }
  return [...counts].map(([position, count]) => ({ position, count }));
}

/** What makes a proposal that team. */
export function changesTo(
  slots: readonly TeamSlot[],
  team: Hired
): ProposalOperation[] {
  const changes: ProposalOperation[] = [];
  const wanted = new Map(team.map(own => [own.position, own.count]));
  const now = new Map(hiredOf(slots).map(own => [own.position, own.count]));
  for (const position of new Set([...now.keys(), ...wanted.keys()])) {
    const have = now.get(position) ?? 0;
    const want = wanted.get(position) ?? 0;
    if (have === want) continue;
    if (position === MANAGER) {
      changes.push({ op: 'set_pm_count', count: want });
      continue;
    }
    const own = slots.filter(slot => slot.template_id === position);
    for (const { slot_id } of own.slice(want)) {
      changes.push({ op: 'remove_slot', slot_id });
    }
    for (let n = have; n < want; n++) {
      changes.push({
        op: 'add_slot',
        template_id: position,
        reason: 'In the team of the base run',
      });
    }
  }
  // There may be no room for one before another is gone
  const adds = (change: ProposalOperation) => Number(change.op === 'add_slot');
  return changes.sort((a, b) => adds(a) - adds(b));
}

export interface Swap {
  position: string;
  model: string;
}

/** `coder=some/model`; a model's name may have an `=` in it. */
export function parseSwap(text: string): Swap | undefined {
  const at = text.indexOf('=');
  const position = text.slice(0, at).trim();
  const model = text.slice(at + 1).trim();
  return at < 1 || position === '' || model === ''
    ? undefined
    : { position, model };
}

/** The runs a swap of `position` can be compared with. */
function comparable(base: BenchmarkResult, position: string): BenchmarkRun[] {
  return base.results.filter(
    run =>
      eraOf(run) === 'current' &&
      run.hired !== undefined &&
      (position === 'ceo' || run.hired.some(own => own.position === position))
  );
}

/** A swap for the model the position had already costs time and says nothing. */
export function refuseSame(base: BenchmarkResult, swap: Swap): void {
  const had =
    base.team?.find(({ position }) => position === swap.position)?.model ??
    base.model;
  if (had === swap.model) {
    throw new Refused(
      `${swap.model} is what the ${swap.position} had already in ${base.id}`
    );
  }
}

/** The tests to do, and why a swap can't be compared with this result. */
export function testsOfSwap(
  base: BenchmarkResult,
  swap: Swap,
  asked: readonly BenchmarkTest[] | undefined
): BenchmarkTest[] {
  if (base.swap !== undefined) {
    throw new Refused(
      `${base.id} is a swap itself: compare with its base run, ${base.swap.against}`
    );
  }
  refuseSame(base, swap);
  if (!base.results.some(run => run.hired !== undefined)) {
    throw new Refused(
      `${base.id} doesn't say which team it had: do the base run again with this version`
    );
  }
  const possible = new Set(
    comparable(base, swap.position).map(({ test }) => test)
  );
  if (possible.size === 0) {
    const positions = new Set(
      base.results.flatMap(run => run.hired ?? []).map(own => own.position)
    );
    throw new Refused(
      `No test of ${base.id} can be compared with a swap of "${swap.position}". Its positions: ${['ceo', ...positions].join(', ')}`
    );
  }
  const missing = (asked ?? []).filter(test => !possible.has(test));
  if (missing.length > 0) {
    throw new Refused(
      `${base.id} has no run to compare with, with a ${swap.position} and the tests as they are now, of: ${missing.map(test => TEST_NAMES[test]).join(', ')}`
    );
  }
  return asked === undefined ? [...possible] : [...asked];
}

/**
 * The team for a round of a swap: that of each round of the base run that had
 * the position, in turn, and from the first again when they are used up.
 */
export function teamOf(
  base: BenchmarkResult,
  swap: Swap,
  test: BenchmarkTest,
  round: number
): Hired {
  const runs = comparable(base, swap.position).filter(run => run.test === test);
  return runs[(round - 1) % runs.length]!.hired!;
}

import type { SnapshotWorker, TeamMember } from '@svanschooten/ai-office-contract';

/** Somebody of a project's team, now or before. */
export interface Teammate extends SnapshotWorker {
  /** The ids it had before it left and came back. */
  earlierIds: readonly string[];
}

export const hasLeft = (worker: { status?: string | undefined }): boolean => worker.status === 'terminated';

/** Those at work as they are now, with those who left; everybody once. */
export function withPast(now: readonly SnapshotWorker[], whole: readonly TeamMember[]): Teammate[] {
  const present = new Map(now.map(w => [w.id, w]));
  const team = whole.map((member): Teammate => {
    const at = present.get(member.id);
    present.delete(member.id);
    return { queueDepth: 0, ...member, ...at };
  });
  // Hired since the list of the whole team was read
  for (const worker of present.values()) team.push({ ...worker, earlierIds: [] });
  return team.sort((a, b) => Number(hasLeft(a)) - Number(hasLeft(b)));
}

/** A teammate's name by its id, also by one from before it came back. */
export const nameIn = (team: readonly Teammate[], id: string): string | undefined =>
  team.find(w => w.id === id || w.earlierIds.includes(id))?.name;

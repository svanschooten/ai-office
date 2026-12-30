/** Where the user wants to look at the work before it goes on. Pure. */
import type { Checkpoint, InboxItem, PostProjectsByIdCheckpointsBody } from '@svanschooten/ai-office-contract';
import type { Tone } from './states';

export type NewCheckpoint = PostProjectsByIdCheckpointsBody;
type Kind = NewCheckpoint['kind'];

/** The kinds to choose from, and what they mean. */
export const KINDS: ReadonlyArray<{ kind: Kind; label: string }> = [
  { kind: 'design', label: 'The design is ready, before anything is built on it' },
  { kind: 'milestones', label: 'Every milestone' },
  { kind: 'result', label: 'The final result, before the project is completed' },
  { kind: 'cost', label: 'An amount of money is spent' },
  { kind: 'own', label: 'In my own words' },
];

/** One as it is being filled in. */
export interface TypedCheckpoint {
  kind: Kind;
  text: string;
  amount: string;
  approval: boolean;
}
export const nothingTyped = (): TypedCheckpoint => ({ kind: 'design', text: '', amount: '', approval: true });

/** What it says, or what is still wrong with it. */
export function readCheckpoint({ kind, text, amount, approval }: TypedCheckpoint): { value?: NewCheckpoint; problem?: string } {
  if (kind === 'own') {
    const said = text.replace(/\s+/g, ' ').trim();
    return said === '' ? { problem: 'Say when you want to look.' } : { value: { kind, text: said, approval } };
  }
  if (kind !== 'cost') return { value: { kind, approval } };
  const dollars = amount.trim() === '' ? Number.NaN : Number(amount);
  return dollars > 0 && Number.isFinite(dollars)
    ? { value: { kind, amount: dollars, approval } }
    : { problem: 'Give an amount in dollars above 0, such as 2.5.' };
}

export const wordsOf = ({ kind, text, amount }: NewCheckpoint): string =>
  kind === 'own' ? (text ?? '') : kind === 'cost' ? `$${amount} is spent` : KINDS.find(k => k.kind === kind)!.label;

/** What the user typed as task ids, in any way of writing them. */
export const tasksIn = (text: string): string[] => [...new Set(text.toUpperCase().match(/[^\s,;]+/g) ?? [])];

/** How far it is. */
export function checkpointLook({ status, after, kind }: Checkpoint): { label: string; tone: Tone } {
  switch (status) {
    case 'proposed':
      return { label: 'Proposed', tone: 'highlight' };
    case 'open':
      return { label: 'Not reached', tone: 'muted' };
    case 'placed':
      return { label: `After ${after.join(', ')}`, tone: 'info' };
    case 'waiting':
      return { label: 'Waits for you', tone: 'highlight' };
    case 'passed':
      return { label: kind === 'milestones' ? 'All passed' : 'Passed', tone: 'ok' };
  }
}

/** The checkpoint that an item in the inbox tells of. */
export function checkpointIn({ id, projectId }: Pick<InboxItem, 'id' | 'projectId'>): string | undefined {
  const prefix = `checkpoint-${projectId ?? ''}-`;
  return projectId !== undefined && id.startsWith(prefix) ? id.slice(prefix.length) : undefined;
}

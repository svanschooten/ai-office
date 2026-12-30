/** What the inbox holds besides messages that can be answered. Pure. */
import type { InboxItem, Project, StaffRequest } from '@svanschooten/ai-office-contract';
import { AWAITS_USER } from './states';

/**
 * Without those that tell of a decision shown as such: the daemon also
 * lists a team or plan to approve, and each staff request, as an item.
 */
export function withoutDecisions(
  items: readonly InboxItem[],
  projects: readonly Pick<Project, 'id' | 'status'>[],
  staff: readonly Pick<StaffRequest, 'id'>[]
): InboxItem[] {
  const decided = new Set(projects.filter(p => AWAITS_USER.includes(p.status)).map(p => p.id));
  const requests = new Set(staff.map(s => s.id));
  return items.filter(
    ({ id, projectId }) => !requests.has(id) && !(/^(q-approval|resume)-/.test(id) && decided.has(projectId ?? ''))
  );
}

/** Who wrote an item: the daemon calls the CEO by its address. */
export const senderOf = ({ senderId, senderName }: InboxItem): string => (senderId === 'ceo' ? 'CEO' : senderName);

/**
 * Whether an answer reaches someone. The CEO doesn't read one to what it
 * wrote: it is asked anew, in its chat.
 */
export const canAnswer = (item: InboxItem): boolean => isMessage(item) && item.senderId !== 'ceo';

/** Whether an item is a message. The others tell of a project, and go when that changes. */
export const isMessage = ({ id }: Pick<InboxItem, 'id'>): boolean => !/^(q-approval|resume|staff|checkpoint)-/.test(id);

/** Whether an item is made from how things are now, a worker's question from its state among them: no message is kept of it. */
export const isPassing = ({ id }: Pick<InboxItem, 'id'>): boolean => /^(q|resume|staff|checkpoint)-/.test(id);

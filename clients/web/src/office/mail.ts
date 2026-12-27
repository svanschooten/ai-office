/** What the building says of a message: who wrote to whom, what about, and how far it has come. */
import type { Message } from '@svanschooten/ai-office-contract';
import { computed } from 'vue';
import { useSnapshot } from '@/api/queries';
import type { Tone } from '@/lib/states';

/** The office's own jobs for the CEO are named in code: `ANALYZE_PROJECT`. */
export const isJob = (m: Pick<Message, 'subject'>): boolean => /^[A-Z]+(_[A-Z]+)+$/.test(m.subject);
export const titleOf = (m: Pick<Message, 'subject'>): string =>
  isJob(m) ? m.subject[0]! + m.subject.slice(1).toLowerCase().replaceAll('_', ' ') : m.subject;

/** Whether it is the user's to settle. A worker's question to them goes through the CEO. */
const isForUser = (m: Message) => m.to === 'user' || (m.intent === 'request' && m.subject === 'Question');

export function mailState(message: Message): { label: string; tone: Tone } {
  const mine = isForUser(message);
  switch (message.status) {
    case 'awaiting_user':
      return { label: 'Waits for you', tone: 'warn' };
    case 'pending':
      return mine ? { label: 'Open', tone: 'warn' } : { label: 'Queued', tone: 'info' };
    case 'reserved':
    case 'processing':
      return { label: 'Being read', tone: 'info' };
    case 'waiting':
      return { label: 'Waits for someone else', tone: 'info' };
    case 'completed':
      return { label: mine ? 'Done' : 'Read', tone: 'muted' };
    case 'cancelled':
      return { label: mine ? 'Dismissed' : 'Cancelled', tone: 'muted' };
    default:
      return { label: 'Not delivered', tone: 'danger' };
  }
}

/** The names of those who write, and of the projects. */
export function useNames() {
  const snapshot = useSnapshot();
  const workers = computed(() => new Map(snapshot.data.value?.workers.map(w => [`worker:${w.id}`, w.name]) ?? []));
  const projects = computed(() => new Map(snapshot.data.value?.projects.map(p => [p.id, p.name ?? p.id]) ?? []));
  function who(address: string): string {
    if (address === 'user') return 'You';
    if (address === 'ceo') return 'CEO';
    if (address === 'SYSTEM') return 'The office';
    // Someone who left, or a position or project
    return workers.value.get(address) ?? address.replace(/^worker:/, '');
  }
  return { who, projectName: (id: string) => projects.value.get(id) ?? id };
}

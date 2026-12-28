/** Where the app opens: on the first steps while the office has no projects, else on the inbox. */
import { api, may } from '@/api/client';

const LATER = 'aio.start.later';

/** Don't open on the first steps again in this browser; the projects page still leads there. */
export function notNow(): void {
  try {
    localStorage.setItem(LATER, '1');
  } catch {
    // Then it opens there again
  }
}

function putOff(): boolean {
  try {
    return localStorage.getItem(LATER) !== null;
  } catch {
    return false;
  }
}

export async function firstPage(): Promise<'/start' | '/inbox'> {
  if (!may('approve') || putOff()) return '/inbox';
  try {
    const { items } = await api.getProjects({ limit: 1 }, { timeoutMs: 5000 });
    return items.length === 0 ? '/start' : '/inbox';
  } catch {
    // The app says what is wrong
    return '/inbox';
  }
}

/** How a step stands: fine, or something to look at. Undefined while that isn't known. */
export type StepState = 'ok' | 'look' | undefined;

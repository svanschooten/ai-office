/** Names for the ids and addresses the API speaks in. */
import { useProjects, useSnapshot } from '@/api/queries';

export function useNames() {
  const projects = useProjects();
  const snapshot = useSnapshot();

  const project = (id: string) =>
    projects.data.value?.find(p => p.id === id)?.name ?? id;

  const worker = (id: string) =>
    snapshot.data.value?.workers.find(w => w.id === id)?.name ?? id;

  /** `worker:<id>` as its name; `user` as you; others as they are. */
  const actor = (address: string) => {
    if (address === 'user') return 'You';
    if (address === 'ceo') return 'CEO';
    const [kind, ...rest] = address.split(':');
    if (kind === 'worker' && rest.length > 0) return worker(rest.join(':'));
    return address;
  };

  return { project, worker, actor };
}

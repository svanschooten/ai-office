/**
 * What the views read. Each query is refreshed by the live stream when an
 * event makes it stale (keys.ts), so none of them polls.
 */
import {
  allPages,
  type ApiEvent,
  type Position,
  type StaffRequest,
} from '@ai-office/contract';
import { useQuery } from '@tanstack/vue-query';
import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { api } from './client';
import { keys } from './keys';

export function useStatus() {
  return useQuery({
    queryKey: keys.status,
    queryFn: () => api.getOfficeStatus(),
  });
}

export function useSnapshot() {
  return useQuery({
    queryKey: keys.snapshot,
    queryFn: () => api.getOfficeSnapshot(),
  });
}

export function useInbox() {
  return useQuery({
    queryKey: keys.inbox,
    queryFn: () => allPages(query => api.getInbox(query)),
  });
}

export function useProjects() {
  return useQuery({
    queryKey: keys.projects,
    queryFn: () => allPages(query => api.getProjects(query)),
  });
}

/** A project and its version, to answer it with `ifMatch`. */
export function useProject(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.project(toValue(id))),
    queryFn: async () => {
      let etag: string | undefined;
      const project = await api.getProjectsById(toValue(id), {
        onVersion: tag => (etag = tag),
      });
      return { project, etag };
    },
  });
}

export function usePlan(
  id: MaybeRefOrGetter<string>,
  enabled: MaybeRefOrGetter<boolean>
) {
  return useQuery({
    queryKey: computed(() => keys.plan(toValue(id))),
    queryFn: () => api.getProjectsByIdPlan(toValue(id)),
    enabled: () => toValue(enabled),
  });
}

/** The team proposal and its version, while there is one to answer. */
export function useProposal(
  id: MaybeRefOrGetter<string>,
  enabled: MaybeRefOrGetter<boolean>
) {
  return useQuery({
    queryKey: computed(() => keys.proposal(toValue(id))),
    queryFn: async () => {
      let etag: string | undefined;
      const proposal = await api.getProjectsByIdTeamProposal(toValue(id), {
        onVersion: tag => (etag = tag),
      });
      return { proposal, etag };
    },
    enabled: () => toValue(enabled),
  });
}

export function useTasks(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.tasks(toValue(id))),
    queryFn: () =>
      allPages(query => api.getProjectsByIdTasks(toValue(id), query)),
  });
}

export function useThreads(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.threads(toValue(id))),
    queryFn: () =>
      allPages(query => api.getMessagesBoard({ ...query, project: toValue(id) })),
  });
}

export function useThread(
  id: MaybeRefOrGetter<string>,
  thread: MaybeRefOrGetter<string | undefined>
) {
  return useQuery({
    queryKey: computed(() => keys.thread(toValue(id), toValue(thread) ?? '')),
    queryFn: () =>
      allPages(query =>
        api.getMessages({
          ...query,
          project: toValue(id),
          thread: toValue(thread),
        })
      ),
    enabled: () => toValue(thread) !== undefined,
  });
}

const STAFF_EVENTS = 'staff.requested,staff.approved,staff.rejected';

/**
 * Staff requests that still wait for an answer. There is no list of them:
 * they are found from the events that announce and settle them.
 */
export function usePendingStaff(project?: MaybeRefOrGetter<string | undefined>) {
  return useQuery({
    queryKey: computed(() => [...keys.staff, toValue(project) ?? '']),
    queryFn: async () => {
      const { items } = await api.getEvents({
        types: STAFF_EVENTS,
        project: toValue(project),
        last: 200,
      });
      const open = new Set<string>();
      for (const event of items) {
        const id = requestIdOf(event);
        if (id === undefined) continue;
        if (event.type === 'staff.requested') open.add(id);
        else open.delete(id);
      }
      const requests = await Promise.all(
        [...open].map(id => api.getStaffRequestsById(id).catch(() => undefined))
      );
      return requests.filter(
        (r): r is StaffRequest => r !== undefined && r.status === 'proposed'
      );
    },
  });
}

function requestIdOf(event: ApiEvent): string | undefined {
  const data = event.data as { requestId?: unknown; id?: unknown } | null;
  const id = data?.requestId ?? data?.id;
  return typeof id === 'string' ? id : undefined;
}

/** Each position's role, by id. */
export function usePositions() {
  return useQuery({
    queryKey: keys.positions,
    queryFn: () => allPages(query => api.getPositions(query)),
    select: (positions: Position[]) =>
      new Map(positions.map(p => [p.id, p])),
    staleTime: 5 * 60_000,
  });
}

export function useUsage(project: MaybeRefOrGetter<string | undefined>) {
  return useQuery({
    queryKey: computed(() => [...keys.usage, toValue(project) ?? '']),
    queryFn: () => api.getUsage({ project: toValue(project) }),
  });
}

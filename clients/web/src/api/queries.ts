/**
 * What the views read. Each query is refreshed by the live stream when an
 * event makes it stale (keys.ts), so none of them polls.
 */
import { allPages, type Position } from '@ai-office/contract';
import { useQuery } from '@tanstack/vue-query';
import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { api } from './client';
import { keys } from './keys';

/**
 * The most a list loads. Past it the view shows the first ones, oldest
 * first, and says so where a list may get that long (inbox, tasks): these
 * lists stay far smaller in use, and the cap keeps a runaway one from
 * loading page after page.
 */
export const LIST_CAP = 1000;

/** The messages a thread shows: its latest. */
export const THREAD_CAP = 500;

/** Every page of a list, up to `LIST_CAP` items. */
function capped<T>(page: Parameters<typeof allPages<T>>[0]): Promise<T[]> {
  return allPages(page, { max: LIST_CAP });
}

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
    queryFn: () => capped(query => api.getInbox(query)),
  });
}

export function useProjects() {
  return useQuery({
    queryKey: keys.projects,
    queryFn: () => capped(query => api.getProjects(query)),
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
      capped(query => api.getProjectsByIdTasks(toValue(id), query)),
  });
}

export function useThreads(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.threads(toValue(id))),
    queryFn: () =>
      capped(query => api.getMessagesBoard({ ...query, project: toValue(id) })),
  });
}

export function useThread(
  id: MaybeRefOrGetter<string>,
  thread: MaybeRefOrGetter<string | undefined>
) {
  return useQuery({
    queryKey: computed(() => keys.thread(toValue(id), toValue(thread) ?? '')),
    queryFn: async () => {
      const { items } = await api.getMessages({
        project: toValue(id),
        thread: toValue(thread),
        last: THREAD_CAP,
      });
      return items;
    },
    enabled: () => toValue(thread) !== undefined,
  });
}

/** Staff requests that still wait for an answer, of one project or all. */
export function usePendingStaff(project?: MaybeRefOrGetter<string | undefined>) {
  return useQuery({
    queryKey: computed(() => [...keys.staff, toValue(project) ?? '']),
    queryFn: () =>
      capped(query =>
        api.getStaffRequests({
          ...query,
          status: 'proposed',
          project: toValue(project),
        })
      ),
  });
}

/** Each position's role, by id. */
export function usePositions() {
  return useQuery({
    queryKey: keys.positions,
    queryFn: () => capped(query => api.getPositions(query)),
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

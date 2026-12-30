/**
 * What the views read. Each query is refreshed by the live stream when an
 * event makes it stale (keys.ts), so none of them polls.
 */
import { allPages, ApiRequestError, type Position, type PostProjectsByIdCommitsPreviewBody } from '@svanschooten/ai-office-contract';
import { keepPreviousData, useQueries, useQuery } from '@tanstack/vue-query';
import { computed, toValue, type MaybeRefOrGetter, type Ref } from 'vue';
import { api, may } from './client';
import { withPast } from '@/lib/team';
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

/** The latest messages a worker's chat shows, each way. */
export const CHAT_CAP = 100;

/** The messages the mail room shows: the latest. */
export const MAIL_CAP = 100;

/** The states of a message that still waits for someone. */
const OPEN_MAIL = 'pending,reserved,processing,waiting,awaiting_user';

/** The most of a worker's history that is shown. */
export const HISTORY_CAP = 500;

/** As messages name someone the user may write with. */
export const addressOf = (id: string): string => (id === 'ceo' ? id : `worker:${id}`);

/** Every page of a list, up to `LIST_CAP` items. */
function capped<T>(page: Parameters<typeof allPages<T>>[0]): Promise<T[]> {
  return allPages(page, { max: LIST_CAP });
}

export function useStatus() {
  return useQuery({
    queryKey: keys.status,
    queryFn: ({ signal }) => api.getOfficeStatus({ signal }),
  });
}

/** Which sandbox runs code, or why none does. */
export function useExecution() {
  return useQuery({
    queryKey: keys.execution,
    queryFn: ({ signal }) => api.getOfficeExecution({ signal }),
    staleTime: 0,
  });
}

/** A folder on the daemon's machine; without a path, the first workspace root. */
export function useFolder(path: Ref<string | undefined>) {
  return useQuery({
    queryKey: computed(() => [...keys.folders, path.value ?? '']),
    queryFn: ({ signal }) =>
      api.getFolders(path.value === undefined ? {} : { path: path.value }, { signal }),
    placeholderData: keepPreviousData,
    staleTime: 0,
    // A path that is refused stays so
    retry: false,
  });
}

export function useSnapshot() {
  return useQuery({
    queryKey: keys.snapshot,
    queryFn: ({ signal }) => api.getOfficeSnapshot({ signal }),
  });
}

export function useInbox() {
  return useQuery({
    queryKey: keys.inbox,
    queryFn: ({ signal }) => capped(query => api.getInbox(query, { signal })),
  });
}

/**
 * Everyone who worked on a project, also who left. Those at work are as the
 * snapshot has them; an office before 0.7.0 knows of no others.
 */
export function useTeam(id: () => string) {
  const snapshot = useSnapshot();
  const whole = useQuery({
    queryKey: computed(() => keys.team(id())),
    queryFn: ({ signal }) => capped(query => api.getProjectsByIdWorkers(id(), query, { signal })),
    retry: false,
  });
  return computed(() =>
    withPast(snapshot.data.value?.workers.filter(w => w.projectId === id()) ?? [], whole.data.value ?? [])
  );
}

/** What to tell of, and how; an office before 0.5.0 has none. */
export function useNotifications() {
  return useQuery({
    queryKey: keys.notifications,
    queryFn: ({ signal }) => api.getNotifications({ signal }),
    retry: false,
  });
}

/** Whether this browser is told while the web UI is closed. */
export function usePhone(enabled: () => boolean) {
  return useQuery({
    queryKey: keys.phone,
    queryFn: ({ signal }) => api.getNotificationsPhone({ signal }),
    enabled,
    retry: false,
  });
}

/** All browsers that are. */
export function usePhones(enabled: () => boolean) {
  return useQuery({
    queryKey: keys.phones,
    queryFn: ({ signal }) => allPages(query => api.getNotificationsPhones(query, { signal })),
    enabled,
    retry: false,
    staleTime: 0,
  });
}

export function useProjects() {
  return useQuery({
    queryKey: keys.projects,
    queryFn: ({ signal }) => capped(query => api.getProjects(query, { signal })),
  });
}

/** The small jobs and projects at set times. */
export function useRoutines(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.routines,
    queryFn: ({ signal }) => capped(query => api.getRoutines(query, { signal })),
    enabled: () => toValue(enabled),
  });
}

/** What became of the runs of one, the newest first. */
export function useRoutineRuns(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.routineRuns(toValue(id))),
    queryFn: ({ signal }) => capped(query => api.getRoutinesByIdRuns(toValue(id), query, { signal })),
  });
}

/** A project and its version, to answer it with `ifMatch`. */
export function useProject(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.project(toValue(id))),
    queryFn: async ({ signal }) => {
      let etag: string | undefined;
      const project = await api.getProjectsById(toValue(id), {
        signal,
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
    queryFn: ({ signal }) => api.getProjectsByIdPlan(toValue(id), { signal }),
    enabled: () => toValue(enabled),
  });
}

/** What the analysis asks the user, and the answers so far. */
export function useAnswers(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.answers(toValue(id))),
    queryFn: ({ signal }) => api.getProjectsByIdAnswers(toValue(id), { signal }),
  });
}

/** The team proposal and its version, while there is one to answer. */
export function useProposal(
  id: MaybeRefOrGetter<string>,
  enabled: MaybeRefOrGetter<boolean>
) {
  return useQuery({
    queryKey: computed(() => keys.proposal(toValue(id))),
    queryFn: async ({ signal }) => {
      let etag: string | undefined;
      const proposal = await api.getProjectsByIdTeamProposal(toValue(id), {
        signal,
        onVersion: tag => (etag = tag),
      });
      return { proposal, etag };
    },
    enabled: () => toValue(enabled),
  });
}

const tasksOf = (project: string) => ({
  queryKey: keys.tasks(project),
  queryFn: ({ signal }: { signal: AbortSignal }) => capped(query => api.getProjectsByIdTasks(project, query, { signal })),
});

export function useTasks(id: MaybeRefOrGetter<string>, enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery(computed(() => ({ ...tasksOf(toValue(id)), enabled: toValue(enabled) })));
}

/** What a query per project found, by project, and why those that found nothing failed. */
function byProject<T>(projects: MaybeRefOrGetter<readonly string[]>, queries: Readonly<Ref<ReadonlyArray<{ data: T | undefined; error: unknown }>>>) {
  const found = computed(
    () => new Map(toValue(projects).flatMap((id, i) => (queries.value[i]?.data ? [[id, queries.value[i].data] as const] : [])))
  );
  const errors = computed(
    () =>
      new Map<string, unknown>(
        toValue(projects).flatMap((id, i) => {
          const { data, error } = queries.value[i] ?? {};
          return !data && error ? [[id, error] as const] : [];
        })
      )
  );
  return { found, errors };
}

/** The tasks of several projects, by project, and why those of some can't be read; those not read yet are in neither. */
export function useTasksOf(projects: MaybeRefOrGetter<readonly string[]>) {
  const queries = useQueries({ queries: computed(() => toValue(projects).map(tasksOf)) });
  const { found: tasks, errors } = byProject(projects, queries);
  return { tasks, errors };
}

/** The notes kept in several projects, by project, the last written first, and why those of some can't be read; those not read yet are in neither. */
export function useNotesOf(projects: MaybeRefOrGetter<readonly string[]>) {
  const queries = useQueries({
    queries: computed(() =>
      toValue(projects).map(project => ({
        queryKey: keys.notes(project),
        queryFn: async ({ signal }: { signal: AbortSignal }) => {
          const notes = await capped(query => api.getProjectsByIdNotes(project, query, { signal }));
          return notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        },
        staleTime: 0,
      }))
    ),
  });
  const { found: notes, errors } = byProject(projects, queries);
  return { notes, errors };
}

/** One worker's notes, with their text. */
export function useNotes(project: MaybeRefOrGetter<string | undefined>, notes: MaybeRefOrGetter<string | undefined>) {
  return useQuery({
    queryKey: computed(() => keys.notesText(toValue(project) ?? '', toValue(notes) ?? '')),
    queryFn: ({ signal }) => api.getProjectsByIdNotesByNotes(toValue(project)!, toValue(notes)!, { signal }),
    enabled: () => toValue(project) !== undefined && toValue(notes) !== undefined,
    staleTime: 0,
  });
}

export function useThreads(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.threads(toValue(id))),
    queryFn: ({ signal }) =>
      capped(query =>
        api.getMessagesBoard({ ...query, project: toValue(id) }, { signal })
      ),
  });
}

export function useThread(
  id: MaybeRefOrGetter<string>,
  thread: MaybeRefOrGetter<string | undefined>
) {
  return useQuery({
    queryKey: computed(() => keys.thread(toValue(id), toValue(thread) ?? '')),
    queryFn: async ({ signal }) => {
      const { items } = await api.getMessages(
        { project: toValue(id), thread: toValue(thread), last: THREAD_CAP },
        { signal }
      );
      return items;
    },
    enabled: () => toValue(thread) !== undefined,
  });
}

/** The user's messages with a worker, and what went through the CEO (lib/chat.ts); or with the CEO itself, as `ceo`. */
export function useChat(worker: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.chat(toValue(worker))),
    queryFn: async ({ signal }) => {
      const address = addressOf(toValue(worker));
      const latest = async (filter: { from: string; to: string; intent?: string }) =>
        (await api.getMessages({ ...filter, last: CHAT_CAP }, { signal })).items;
      if (address === 'ceo') {
        const [sent, received] = await Promise.all([
          latest({ from: 'user', to: address }),
          // Its notices to the user are in the inbox
          latest({ from: address, to: 'user', intent: 'response' }),
        ]);
        return { sent, received, toCeo: [], fromCeo: [] };
      }
      const [sent, received, toCeo, fromCeo] = await Promise.all([
        latest({ from: 'user', to: address }),
        latest({ from: address, to: 'user' }),
        latest({ from: address, to: 'ceo', intent: 'request' }),
        latest({ from: 'ceo', to: address, intent: 'response' }),
      ]);
      return { sent, received, toCeo, fromCeo };
    },
  });
}

/** The latest messages of the whole office, or of those only the ones that are `dead` or wait for the CEO. */
export function useMail(which: 'all' | 'open' | 'dead' | 'ceo', enabled: MaybeRefOrGetter<boolean> = true) {
  const filter = { all: {}, open: { status: OPEN_MAIL }, dead: { status: 'dead' }, ceo: { to: 'ceo', status: 'pending' } }[which];
  return useQuery({
    queryKey: [...keys.mail, which],
    queryFn: async ({ signal }) => (await api.getMessages({ ...filter, last: MAIL_CAP }, { signal })).items,
    enabled: () => toValue(enabled),
  });
}

/** One message. */
export function useMessage(id: MaybeRefOrGetter<string>, enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: computed(() => [...keys.mail, 'message', toValue(id)]),
    queryFn: ({ signal }) => api.getMessagesById(toValue(id), { signal }),
    enabled: () => toValue(enabled),
  });
}

/** Who was hired and who left last, the oldest first. */
export function useArrivals() {
  return useQuery({
    queryKey: keys.arrivals,
    queryFn: async ({ signal }) =>
      (await api.getEvents({ types: 'worker.hired,worker.terminated', last: 8 }, { signal })).items,
  });
}

/** The last entries of a worker's history, oldest first. */
export function useHistory(worker: MaybeRefOrGetter<string>, last: MaybeRefOrGetter<number>) {
  return useQuery({
    queryKey: computed(() => [...keys.history(toValue(worker)), String(toValue(last))]),
    queryFn: async ({ signal }) => {
      const id = toValue(worker);
      try {
        return (await api.getWorkersByIdHistory(id, { last: toValue(last) }, { signal })).items;
      } catch (error) {
        // A daemon older than this page only reads it from the start
        if (!(error instanceof ApiRequestError) || error.status !== 400) throw error;
        // All of it: the latest come last
        const all = await allPages(query => api.getWorkersByIdHistory(id, query, { signal }));
        return all.slice(-toValue(last));
      }
    },
    // Those shown stay while earlier ones load
    placeholderData: keepPreviousData,
  });
}

/** Staff requests that still wait for an answer, of one project or all. */
export function usePendingStaff(project?: MaybeRefOrGetter<string | undefined>) {
  return useQuery({
    queryKey: computed(() => [...keys.staff, toValue(project) ?? '']),
    queryFn: ({ signal }) =>
      capped(query =>
        api.getStaffRequests(
          { ...query, status: 'proposed', project: toValue(project) },
          { signal }
        )
      ),
  });
}

/** Each position's role, by id. */
export function usePositions(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.positions,
    queryFn: ({ signal }) =>
      capped(query => api.getPositions(query, { signal })),
    select: (positions: Position[]) =>
      new Map(positions.map(p => [p.id, p])),
    staleTime: 5 * 60_000,
    enabled: () => toValue(enabled),
  });
}

/** The office's lessons, with a project's own if one is named, and the most a position has. */
export function useLessons(project: MaybeRefOrGetter<string | undefined>) {
  return useQuery({
    queryKey: computed(() => keys.lessonsOf(toValue(project))),
    queryFn: async ({ signal }) => {
      let maxPerPosition = 0;
      const lessons = await capped(async query => {
        const page = await api.getLessons({ ...query, project: toValue(project) }, { signal });
        ({ maxPerPosition } = page);
        return page;
      });
      return { lessons, maxPerPosition };
    },
    // An edit of the file by hand is in no event
    staleTime: 0,
  });
}

/** Lessons drafted from reviews that wait for the user, oldest first. */
export function useLessonProposals(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.lessonProposals,
    queryFn: ({ signal }) => capped(query => api.getLessonsProposals(query, { signal })),
    enabled: () => toValue(enabled),
  });
}

/** The facts the office remembers of the user, and the most there can be. */
export function useMemory() {
  return useQuery({
    queryKey: keys.memory,
    queryFn: ({ signal }) => api.getMemory({ signal }),
  });
}

/** Facts drafted from what the user typed that wait for them, and whether any are. */
export function useMemoryProposals(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.memoryProposals,
    queryFn: ({ signal }) => api.getMemoryProposals({ signal }),
    enabled: () => toValue(enabled),
  });
}

/** The connections, with their tools as the user agreed to them. */
export function useConnections(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.connections,
    queryFn: ({ signal }) => capped(query => api.getConnections(query, { signal })),
    enabled: () => toValue(enabled),
  });
}

/** The services the office knows the address of; the admin's to see. */
export function useConnectionServices(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.connectionServices,
    queryFn: async ({ signal }) => (await api.getConnectionServices({ signal })).services,
    enabled: () => toValue(enabled),
  });
}

/** The calls of tools that wait for you, or are on their way; a daemon before 0.7.0 has none. */
export function useConnectionCalls() {
  return useQuery({
    queryKey: keys.connectionCalls,
    queryFn: ({ signal }) => capped(query => api.getConnectionCalls(query, { signal })),
    retry: false,
  });
}

/** One call, also once it is settled. */
export function useConnectionCall(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.connectionCall(toValue(id))),
    queryFn: ({ signal }) => api.getConnectionCallsById(toValue(id), { signal }),
  });
}

/** What a project has from outside: its connections, and whether its workers may use the web. */
export function useOutside(project: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.outside(toValue(project))),
    queryFn: ({ signal }) => api.getProjectsByIdConnections(toValue(project), { signal }),
  });
}

/** The latest its workers sent there; only once asked for. */
export function useOutgoing(project: MaybeRefOrGetter<string>, enabled: MaybeRefOrGetter<boolean>) {
  return useQuery({
    queryKey: computed(() => keys.outgoing(toValue(project))),
    queryFn: async ({ signal }) => (await api.getProjectsByIdOutgoing(toValue(project), { limit: 100 }, { signal })).items,
    enabled: () => toValue(enabled),
    staleTime: 0,
  });
}

const usageOf = (project: string | undefined) => ({
  queryKey: keys.usageOf(project),
  queryFn: ({ signal }: { signal: AbortSignal }) => api.getUsage({ project }, { signal }),
});

export function useUsage(project: MaybeRefOrGetter<string | undefined>) {
  return useQuery(computed(() => usageOf(toValue(project))));
}

/** What each of these projects used, by its id: only those that are known. */
export function useUsages(projects: MaybeRefOrGetter<readonly string[]>) {
  const queries = useQueries({ queries: computed(() => toValue(projects).map(usageOf)) });
  return computed(
    () => new Map(toValue(projects).flatMap((id, i) => (queries.value[i]?.data ? [[id, queries.value[i].data] as const] : [])))
  );
}

/** Runs of the benchmark on the office's machine; in no event, so asked for often while one is at work. */
export function useBenchmarkRuns() {
  return useQuery({
    queryKey: keys.benchmarkRuns,
    queryFn: ({ signal }) => api.getBenchmarkRuns({ signal }),
    refetchInterval: ({ state: { data } }) =>
      data?.starting === true || data?.items.some(({ state }) => state === 'running') === true ? 3_000 : 60_000,
  });
}

/** Where the user wants to look before the work goes on, in the order they were made. */
export function useCheckpoints(id: () => string) {
  return useQuery({
    queryKey: computed(() => keys.checkpoints(id())),
    queryFn: ({ signal }) => capped(query => api.getProjectsByIdCheckpoints(id(), query, { signal })),
  });
}

/** A project's save points, oldest first. */
export function useSavePoints(id: () => string, enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: computed(() => [...keys.files(id()), 'points']),
    queryFn: ({ signal }) => capped(query => api.getProjectsByIdSavePoints(id(), query, { signal })),
    enabled: () => toValue(enabled),
  });
}

/** What a commit of a project's work in the user's own git would be; asked for only with a choice. */
export function useCommitPreview(id: () => string, choice: MaybeRefOrGetter<PostProjectsByIdCommitsPreviewBody | undefined>) {
  return useQuery({
    queryKey: computed(() => [...keys.files(id()), 'commit', toValue(choice)]),
    queryFn: ({ signal }) => api.postProjectsByIdCommitsPreview(id(), toValue(choice)!, { signal }),
    staleTime: 0,
    enabled: () => toValue(choice) !== undefined,
    // While other files are picked, the last look stays on the screen
    placeholderData: keepPreviousData,
  });
}

/** The commits the office made there, oldest first. */
export function useCommits(id: () => string) {
  return useQuery({
    queryKey: computed(() => [...keys.files(id()), 'commits']),
    queryFn: async ({ signal }) => (await api.getProjectsByIdCommits(id(), { signal })).items,
  });
}

/** Where one can be pushed to, and what goes along. */
export function usePush(id: () => string, commit: () => string) {
  return useQuery({
    queryKey: computed(() => [...keys.files(id()), 'push', commit()]),
    queryFn: ({ signal }) => api.getProjectsByIdCommitsPush(id(), { commit: commit() }, { signal }),
    staleTime: 0,
  });
}

interface Range {
  from: string;
  /** Unset for the files as they are now. */
  to?: string;
}

/** What changed in a project's files, without the lines. No event tells of files, so these are asked for again each time. */
export function useChanges(id: () => string, range: MaybeRefOrGetter<Range>) {
  return useQuery({
    queryKey: computed(() => [...keys.files(id()), 'changes', toValue(range)]),
    queryFn: ({ signal }) => api.getProjectsByIdChanges(id(), toValue(range), { signal }),
    staleTime: 0,
  });
}

/** The lines that changed in one file; asked for only when it is open. */
export function useFileChange(id: () => string, one: MaybeRefOrGetter<(Range & { file: string }) | undefined>) {
  return useQuery({
    queryKey: computed(() => [...keys.files(id()), 'change', toValue(one)]),
    queryFn: ({ signal }) => api.getProjectsByIdChanges(id(), { ...toValue(one)!, patch: 'true' }, { signal }),
    staleTime: 0,
    enabled: () => toValue(one) !== undefined,
  });
}

/** What a folder of a project holds, now or `at` a save point. */
export function useFiles(id: () => string, where: MaybeRefOrGetter<{ folder?: string; at?: string }>) {
  return useQuery({
    queryKey: computed(() => [...keys.files(id()), 'folder', toValue(where)]),
    queryFn: ({ signal }) => api.getProjectsByIdFiles(id(), toValue(where), { signal }),
    staleTime: 0,
  });
}

/** What is in a file, if that is text. */
export function useFileText(id: () => string, which: MaybeRefOrGetter<{ path: string; at?: string } | undefined>) {
  return useQuery({
    queryKey: computed(() => [...keys.files(id()), 'text', toValue(which)]),
    queryFn: ({ signal }) => api.getProjectsByIdFilesText(id(), toValue(which)!, { signal }),
    staleTime: 0,
    enabled: () => toValue(which) !== undefined,
  });
}

/** What can open files on the office's own computer, and whether this browser is there. */
export function useDesktop() {
  return useQuery({
    queryKey: keys.desktop,
    queryFn: ({ signal }) => api.getDesktop({ signal }),
    // The office looks for programs each time, and few come or go
    staleTime: 5 * 60_000,
    retry: false,
    enabled: () => may('admin'),
  });
}

/** What the user said of results side by side. */
export function useBenchmarkVerdicts() {
  return useQuery({
    queryKey: keys.benchmarkVerdicts,
    queryFn: ({ signal }) => api.getBenchmarkComparisons({ signal }),
  });
}

/** Benchmark results, newest first. */
export function useBenchmarks() {
  return useQuery({
    queryKey: keys.benchmarks,
    queryFn: async ({ signal }) => {
      let rest: Pick<Awaited<ReturnType<typeof api.getBenchmarks>>, 'invalid' | 'shared'> | undefined;
      const results = await capped(async query => {
        const page = await api.getBenchmarks(query, { signal });
        rest = page;
        return page;
      });
      results.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      return { results, invalid: rest?.invalid ?? [], shared: rest?.shared };
    },
    // A run adds its results while the page is open, and in no event
    refetchInterval: 60_000,
  });
}

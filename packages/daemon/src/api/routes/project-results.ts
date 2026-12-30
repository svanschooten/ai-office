import { z } from 'zod';
import type { OfficeEvent } from '@svanschooten/ai-office-core/events';
import { CLOSED_TASK_STATUSES } from '@svanschooten/ai-office-core/tasks';
import type { Project } from '@svanschooten/ai-office-core/types';
import type { UsageTotals } from '../../store/repositories/usage';
import { route } from '../route';
import { ProjectResultsResource } from '../schemas/resources';
import type { ApiDeps } from './deps';

const Query = z.strictObject({
  all: z.enum(['true', 'false']).optional(),
});

const RESULT_EVENTS = [
  'project.created',
  'project.status_changed',
  'project.completed',
  'project.checkpoint',
  'task.created',
  'task.updated',
  'routine.run',
] as const;

// Proposal and plan approvals wait for the user. Paused, terminal and draft
// states also do not count as time at work.
const WORKING = new Set(['analyzing', 'staffing', 'planning', 'executing']);
const CLOSED_TASKS = new Set<string>(CLOSED_TASK_STATUSES);

type StatusChange = OfficeEvent<'project.status_changed'>;

export function projectResultsRoute(deps: ApiDeps) {
  return route({
    method: 'get',
    path: '/projects/results',
    summary: 'List completed project results, newest first',
    tag: 'projects',
    access: 'read',
    forProjects: 'filtered',
    query: Query,
    response: ProjectResultsResource,
    handler: async ({ query, principal }) => {
      const all = query.all === 'true';
      const projects = deps.ceo.projects
        .listProjects()
        .filter(
          project =>
            (principal.projects === undefined ||
              principal.projects.includes(project.id)) &&
            (project.status === 'completed' || project.status === 'archived') &&
            (all || project.kind !== 'job')
        );
      const database = deps.office.getDatabase();
      const items: z.output<typeof ProjectResultsResource>['items'] = [];
      for (const project of projects) {
        const { id, name } = project;
        const history = await database.events.list({
          projectId: id,
          types: RESULT_EVENTS,
        });
        if (
          !all &&
          (history.some(event => event.type === 'routine.run') ||
            (await database.routines.hasRun(id)))
        )
          continue;
        const timing = resultTiming(project, history);
        if (timing === undefined) continue;

        const usage = await database.usage.projectModels(id);
        const totals: UsageTotals = {
          calls: 0,
          requests: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          cost: 0,
        };
        const models = usage.map(
          ({ backend, model, unpricedCalls, ...modelTotals }) => {
            for (const key of Object.keys(totals) as (keyof UsageTotals)[]) {
              totals[key] += modelTotals[key];
            }
            return { backend, model, unpricedCalls };
          }
        );
        items.push({ id, name: name ?? id, ...timing, totals, models });
      }
      items.sort((a, b) => {
        const aTime =
          a.completedAt === null ? -Infinity : Date.parse(a.completedAt);
        const bTime =
          b.completedAt === null ? -Infinity : Date.parse(b.completedAt);
        return bTime - aTime || a.id.localeCompare(b.id);
      });
      return { items };
    },
  });
}

function resultTiming(project: Project, history: OfficeEvent[]) {
  const transitions = history.filter(
    (event): event is StatusChange => event.type === 'project.status_changed'
  );
  const last = transitions.at(-1);
  if (
    project.status === 'archived' &&
    last !== undefined &&
    (last.data.to !== 'archived' || last.data.from !== 'completed')
  )
    return undefined;

  // Older projects may have a standalone completion event. Don't substitute a
  // later notification for a recorded transition, or use an earlier completion
  // if a subsequent transition shows the project was reopened.
  const notice = history
    .filter(event => event.type === 'project.completed')
    .at(-1);
  const latestWorkChange =
    project.status === 'archived' ? transitions.at(-2) : last;
  const noticeIsCurrent =
    notice !== undefined &&
    (latestWorkChange === undefined || notice.seq > latestWorkChange.seq) &&
    !transitions.some(event => event.data.to === 'completed');
  const finished =
    latestWorkChange?.data.to === 'completed'
      ? latestWorkChange
      : noticeIsCurrent
        ? notice
        : undefined;
  if (
    project.status === 'archived' &&
    last === undefined &&
    finished === undefined
  ) {
    return undefined;
  }

  const created = Date.parse(project.createdAt);
  const end = finished === undefined ? NaN : Date.parse(finished.ts);
  const completedAt =
    finished !== undefined && Number.isFinite(end) ? finished.ts : null;
  const elapsedMs =
    completedAt !== null && end >= created ? end - created : null;
  const start = history.find(event => event.type === 'project.created');
  const first = transitions[0];
  const activeMs =
    finished?.type === 'project.status_changed' &&
    start !== undefined &&
    first !== undefined &&
    elapsedMs !== null
      ? timeAtWork(created, start, first, finished, history)
      : null;
  return { completedAt, elapsedMs, activeMs };
}

// The answer handler creates the requested task before logging the answer.
// Link only creations inside that same wait, with no intervening task updates.
function checkpointChangeTasks(history: OfficeEvent[], completionSeq: number) {
  const waitingSince = new Map<string, number>();
  const created = new Map<string, number>();
  const answeredAt = new Map<number, number>();
  for (const event of history) {
    if (event.seq >= completionSeq) break;
    if (event.type === 'task.created') {
      created.set(event.data.taskId, event.seq);
    } else if (event.type === 'task.updated') {
      created.delete(event.data.taskId);
    } else if (event.type === 'project.checkpoint') {
      const { checkpoint, status, taskId, what } = event.data;
      if (what !== 'dropped' && status === 'waiting') {
        if (!waitingSince.has(checkpoint))
          waitingSince.set(checkpoint, event.seq);
      } else {
        const since = waitingSince.get(checkpoint);
        if (
          what === 'change_requested' &&
          taskId !== undefined &&
          since !== undefined
        ) {
          const creation = created.get(taskId);
          if (creation !== undefined && creation > since) {
            answeredAt.set(creation, event.seq);
            created.delete(taskId);
          }
        }
        waitingSince.delete(checkpoint);
      }
    }
  }
  return answeredAt;
}

function timeAtWork(
  created: number,
  start: OfficeEvent,
  first: StatusChange,
  completion: StatusChange,
  history: OfficeEvent[]
): number | null {
  // Require a history beginning with creation and a continuous chain through
  // completion. A legacy project can have enough data for elapsed time only.
  if (
    first.seq <= start.seq ||
    !['draft', 'analyzing', 'staffing'].includes(first.data.from) ||
    !(Date.parse(first.ts) >= Date.parse(start.ts))
  )
    return null;

  let atWork = 0;
  let previousTime = created;
  let previousStatus = first.data.from;
  const waitingFor = new Set<string>();
  const changeTasks = checkpointChangeTasks(history, completion.seq);
  const tasks = new Map<string, { status: string; availableAt: number }>();
  let boardHistoryComplete = true;
  let usedBoard = false;
  for (const event of history) {
    if (event.seq <= start.seq) continue;
    if (
      event.type !== 'project.status_changed' &&
      event.type !== 'project.checkpoint' &&
      event.type !== 'task.created' &&
      event.type !== 'task.updated'
    )
      continue;
    const at = Date.parse(event.ts);
    if (!(at >= previousTime)) return null;
    if (WORKING.has(previousStatus) && at > previousTime) {
      if (waitingFor.size === 0) {
        atWork += at - previousTime;
      } else {
        // A checkpoint can leave other tasks running. Only exclude the
        // interval when the recorded board proves all its tasks were closed.
        const available = [...tasks.values()].filter(
          task => task.availableAt < event.seq
        );
        if (
          available.length === 0 ||
          available.some(task => !CLOSED_TASKS.has(task.status))
        )
          return null;
        usedBoard = true;
      }
    }
    if (event.type === 'project.status_changed') {
      if (event.data.from !== previousStatus) return null;
      if (event.seq === completion.seq)
        return usedBoard && (!boardHistoryComplete || waitingFor.size > 0)
          ? null
          : atWork;
      previousStatus = event.data.to;
    } else if (event.type === 'project.checkpoint') {
      const { checkpoint, what, status } = event.data;
      if (what !== 'dropped' && status === 'waiting')
        waitingFor.add(checkpoint);
      else waitingFor.delete(checkpoint);
    } else {
      const { taskId, from, to } = event.data;
      const previous = tasks.get(taskId);
      if (
        event.type === 'task.created'
          ? previous !== undefined
          : previous === undefined || previous.status !== from
      )
        boardHistoryComplete = false;
      tasks.set(taskId, {
        status: to,
        availableAt: changeTasks.get(event.seq) ?? event.seq,
      });
    }
    previousTime = at;
  }
  return null;
}

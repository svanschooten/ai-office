/**
 * The office as a building (design/GAME.md, "The building"): which floors
 * there are, who is on each, and what on it waits for the user. Pure: the
 * view feeds it what the API says, and draws what it returns.
 */
import type { CeoState, InboxItem, Project, SnapshotWorker, StaffRequest, Task } from '@ai-office/contract';
import { senderOf, withoutDecisions } from '@/lib/inbox';
import { meets } from './behaviour';

export type RoomKind =
  | 'roof'
  | 'penthouse'
  | 'accounting'
  | 'hr'
  | 'library'
  | 'project'
  | 'lab'
  | 'lounge'
  | 'lobby'
  | 'archive'
  | 'engine';

/** The parts the elevator panel separates: above, the projects, below them, and the basement. */
export type Part = 'top' | 'projects' | 'bottom' | 'basement';

/**
 * `open`: it can be visited. `page`: it has no room yet, and opens a page of
 * the app. `soon`: designed but not built yet, so under
 * scaffolding. `locked`: the token lacks the scope it needs.
 */
export type Access = 'open' | 'page' | 'soon' | 'locked';

/** Someone in the building: a worker, or the CEO. */
export interface Person {
  /** The worker's id, or `ceo`. */
  id: string;
  name: string;
  role: 'ceo' | 'project_manager' | 'worker';
  position: string | undefined;
  status: string;
  /** What a waiting one waits for. */
  waitReason: string | undefined;
  /** The project they work on, also when they are elsewhere. */
  projectId?: string | undefined;
  /** The part of its project's work it takes on: those with the same one sit together. */
  workstream?: string | undefined;
}

/** Something that needs the user's answer. */
export interface Waiting {
  id: string;
  kind: 'team' | 'plan' | 'staff' | 'message';
  text: string;
  /** Whose project it is about, if one's. */
  projectId: string | undefined;
  /** The person who wrote it, as their `id`. */
  from?: string | undefined;
}

export interface Floor {
  /** As in the page's address: the room's kind, or `project-<id>`. */
  id: string;
  kind: RoomKind;
  part: Part;
  /** On its elevator button: `R`, `4`, `G`, `B1`. */
  no: string;
  name: string;
  access: Access;
  /** What a floor without a room opens. */
  page: string | undefined;
  project: Project | undefined;
  /** Who is here. */
  people: readonly Person[];
  /** Who works here and is in the lounge now. */
  away: readonly Person[];
  waiting: readonly Waiting[];
}

export interface Building {
  /** From the roof down. */
  floors: readonly Floor[];
  waiting: readonly Waiting[];
  people: readonly Person[];
}

export interface OfficeData {
  projects: readonly Project[];
  workers: readonly SnapshotWorker[];
  /** Absent for a token limited to projects. */
  ceo?: CeoState | undefined;
  inbox?: readonly InboxItem[] | undefined;
  /** Open staff requests. */
  staff?: readonly StaffRequest[] | undefined;
  /** Who has been idle long enough for a break (behaviour.ts). */
  resting?: ReadonlySet<string> | undefined;
}

interface Room {
  kind: RoomKind;
  part: Part;
  name: string;
  /** Not built yet. */
  soon?: boolean;
  /** Without a room yet: the page it opens. */
  page?: string;
  /** Its use needs the `admin` scope. */
  admin?: boolean;
}

/** The floors that are always there, from the roof down; the projects go between. */
const ROOMS: readonly Room[] = [
  { kind: 'roof', part: 'top', name: 'Roof terrace', soon: true },
  { kind: 'penthouse', part: 'top', name: 'Penthouse' },
  { kind: 'accounting', part: 'top', name: 'Accounting' },
  { kind: 'hr', part: 'top', name: 'HR', admin: true },
  { kind: 'library', part: 'top', name: 'Library', page: '/lessons' },
  { kind: 'lab', part: 'bottom', name: 'Test lab' },
  { kind: 'lounge', part: 'bottom', name: 'Lounge' },
  { kind: 'lobby', part: 'bottom', name: 'Lobby' },
  { kind: 'archive', part: 'basement', name: 'Archive' },
  { kind: 'engine', part: 'basement', name: 'Engine room', admin: true },
];

export const projectName = (project: Project): string => project.name ?? project.id;

export const projectFloorId = (id: string): string => `project-${id}`;

function personOf(worker: SnapshotWorker): Person {
  return {
    id: worker.id,
    name: worker.name,
    // A daemon older than this page sends no role
    role: worker.role ?? 'worker',
    position: worker.position,
    status: worker.status ?? 'unknown',
    waitReason: worker.waitReason ?? undefined,
    projectId: worker.projectId,
    workstream: worker.workstream,
  };
}

/** The start of a message, for a list. */
function firstLine(text: string): string {
  const line = text.trim().split('\n', 1)[0] ?? '';
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

/** Everything that waits for the user: decisions first, then messages. */
function waitingIn({ projects, inbox = [], staff = [] }: OfficeData): Waiting[] {
  const decisions = projects.flatMap((p): Waiting[] => {
    const about = { id: p.id, projectId: p.id };
    if (p.status === 'proposed') return [{ ...about, kind: 'team', text: `${projectName(p)}: team to approve` }];
    if (p.status === 'awaiting_plan_approval') {
      return [{ ...about, kind: 'plan', text: `${projectName(p)}: plan to approve` }];
    }
    return [];
  });
  return [
    ...decisions,
    ...staff.map(
      (s): Waiting => ({
        id: s.id,
        kind: 'staff',
        text: `${s.count} × ${s.positionId} requested`,
        projectId: s.projectId,
      })
    ),
    ...withoutDecisions(inbox, projects, staff).map(
      (m): Waiting => ({
        id: m.id,
        kind: 'message',
        text: `${senderOf(m)}: ${firstLine(m.text.replace(/^\[\w+\] /, ''))}`,
        projectId: m.projectId,
        from: m.senderId.replace(/^worker:/, ''),
      })
    ),
  ];
}

/**
 * The building for what the office holds now. `admin`: whether the user may
 * use the floors that need that scope.
 */
export function buildingOf(data: OfficeData, { admin }: { admin: boolean }): Building {
  const waiting = waitingIn(data);
  // Every ended project can be archived, and only that clears its floor
  const projects = data.projects
    .filter(p => p.status !== 'archived')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

  const ceo: Person[] =
    data.ceo === undefined
      ? []
      : [
          {
            id: 'ceo',
            name: data.ceo.name,
            role: 'ceo',
            position: undefined,
            status: data.ceo.status,
            waitReason: data.ceo.status === 'waiting' ? 'capacity' : undefined,
          },
        ];
  const meeting = new Set(projects.filter(p => meets(p.status)).map(p => p.id));
  const staffed = new Map<string, { here: Person[]; away: Person[] }>(
    projects.map(p => [p.id, { here: [], away: [] }])
  );
  const lounge: Person[] = [];
  for (const worker of data.workers) {
    if (worker.status === 'terminated') continue;
    const person = personOf(worker);
    const team = staffed.get(worker.projectId ?? '');
    // Managers stay by their whiteboard, and a team at its meeting table
    const rests =
      person.role === 'worker' &&
      person.status === 'idle' &&
      data.resting?.has(person.id) === true &&
      !meeting.has(worker.projectId ?? '');
    if (team === undefined || rests) lounge.push(person);
    if (team !== undefined) (rests ? team.away : team.here).push(person);
  }

  const roomFloor = (room: Room): Omit<Floor, 'no'> => ({
    id: room.kind,
    kind: room.kind,
    part: room.part,
    name: room.name,
    access:
      room.admin === true && !admin ? 'locked' : room.soon === true ? 'soon' : room.page === undefined ? 'open' : 'page',
    page: room.page,
    project: undefined,
    people: room.kind === 'penthouse' ? ceo : room.kind === 'lounge' ? lounge : [],
    away: [],
    // Your tray stands in the penthouse; staff requests also hang in HR
    waiting: room.kind === 'penthouse' ? waiting : room.kind === 'hr' && admin ? waiting.filter(w => w.kind === 'staff') : [],
  });
  const floors = [
    ...ROOMS.filter(r => r.part === 'top').map(roomFloor),
    ...projects.map(
      (project): Omit<Floor, 'no'> => ({
        id: projectFloorId(project.id),
        kind: 'project',
        part: 'projects',
        name: projectName(project),
        access: 'open',
        page: undefined,
        project,
        people: staffed.get(project.id)!.here,
        away: staffed.get(project.id)!.away,
        waiting: waiting.filter(w => w.projectId === project.id),
      })
    ),
    ...ROOMS.filter(r => r.part === 'bottom' || r.part === 'basement').map(roomFloor),
  ];
  const ground = floors.findIndex(f => f.kind === 'lobby');
  const number = (f: Omit<Floor, 'no'>, i: number) =>
    f.kind === 'roof' ? 'R' : i === ground ? 'G' : i < ground ? String(ground - i) : `B${i - ground}`;
  return {
    floors: floors.map((f, i) => ({ ...f, no: number(f, i) })),
    waiting,
    people: floors.flatMap(f => f.people),
  };
}

/** How many are in each state, those at work first. */
export function byState(people: readonly Person[]): Array<{ status: string; count: number }> {
  const by = new Map<string, number>();
  for (const { status } of people) by.set(status, (by.get(status) ?? 0) + 1);
  const rank = (s: string) => (STATES.includes(s) ? STATES.indexOf(s) : STATES.length);
  return [...by].sort(([a], [b]) => rank(a) - rank(b)).map(([status, count]) => ({ status, count }));
}
const STATES: readonly string[] = ['working', 'waiting', 'paused', 'idle', 'hired'];

/** The projects that have a floor, from the top down. */
export const projectsOf = (building: Building): Project[] =>
  building.floors.flatMap(f => (f.project === undefined ? [] : [f.project]));

/** Someone in the building, and the project they work on. */
export function personById(building: Building, id: string): { person: Person; project: Project | undefined } | undefined {
  const person = building.people.find(p => p.id === id);
  if (person === undefined) return undefined;
  return { person, project: building.floors.find(f => f.project?.id === person.projectId)?.project };
}

/** Whether a click on it does something. */
export const goesTo = ({ access }: Pick<Floor, 'access'>): boolean => access === 'open' || access === 'page';

export function floorById(building: Building, id: string | undefined): Floor | undefined {
  return building.floors.find(f => f.id === id);
}

/**
 * The floor the elevator goes to next, `up` or down: the nearest one that
 * can be visited, or undefined at the end. From outside the building it
 * goes to the lobby.
 */
export function nextFloor(building: Building, from: string | undefined, up: boolean): Floor | undefined {
  const at = building.floors.findIndex(f => f.id === from);
  if (at === -1) return building.floors.find(f => f.kind === 'lobby');
  const ahead = up ? building.floors.slice(0, at).reverse() : building.floors.slice(at + 1);
  return ahead.find(f => f.access === 'open');
}

/** How much of a project's work is where: the notes on its whiteboard, and the boxes beside it. */
export interface Work {
  todo: number;
  doing: number;
  done: number;
}

/** Which notes moved on the whiteboard, as columns from left to right; a new one didn't. */
export function moves(before: Work, after: Work): Array<{ from: number; to: number }> {
  const columns = (w: Work) => [w.todo, w.doing, w.done];
  const now = columns(after);
  const changes = columns(before).map((n, i) => now[i]! - n);
  const spread = (sign: 1 | -1) => changes.flatMap((n, i) => new Array<number>(Math.max(0, n * sign)).fill(i));
  const gained = spread(1);
  return spread(-1).slice(0, gained.length).map((from, i) => ({ from, to: gained[i]! }));
}

export function workOf(tasks: readonly Pick<Task, 'status'>[]): Work {
  const count = (...statuses: Task['status'][]) => tasks.filter(t => statuses.includes(t.status)).length;
  return {
    todo: count('todo', 'ready'),
    doing: count('in_progress', 'blocked', 'review'),
    done: count('done'),
  };
}

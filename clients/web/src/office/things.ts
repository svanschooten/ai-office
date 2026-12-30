/** The things on a floor that open a panel, by the `opens` of its map. */
import {
  Archive,
  BookUser,
  ChartNoAxesColumn,
  DoorOpen,
  BookOpenText,
  CalendarClock,
  DraftingCompass,
  FlaskConical,
  FileUser,
  Gauge,
  Inbox,
  LibraryBig,
  Lightbulb,
  Mail,
  Mails,
  Medal,
  NotebookPen,
  NotebookText,
  Package,
  PackageCheck,
  Pin,
  Presentation,
  ScrollText,
  Server,
  ShieldCheck,
  Signpost,
  SlidersHorizontal,
  SquareMenu,
  Wrench,
  type LucideIcon,
} from '@lucide/vue';
import type { Scope } from '@/api/client';
import type { RoomKind } from './rooms';

export interface Thing {
  name: string;
  about: string;
  icon: LucideIcon;
  /** The kind of floor it is on. */
  on: RoomKind;
  /** A form or a short list: beside the drawing, not over all of it. */
  narrow?: boolean;
  /** What using it takes, if more than reading. */
  needs?: Scope;
}

export const THINGS = {
  whiteboard: { name: 'Whiteboard', about: 'The tasks, the plan and the brief', icon: Presentation, on: 'project' },
  postbox: { name: 'Post box', about: 'The project’s messages', icon: Mail, on: 'project' },
  plan: { name: 'Meeting table', about: 'The plan and the checkpoints', icon: ScrollText, on: 'project' },
  boxes: { name: 'Finished work', about: 'The tasks that are done, and the files', icon: Package, on: 'project' },
  sign: { name: 'Floor sign', about: 'Pause, resume, the budget and the memory', icon: Signpost, on: 'project', narrow: true },
  note: { name: 'Reception', about: 'Small jobs, and what you missed', icon: NotebookPen, on: 'lobby', narrow: true },
  directory: { name: 'Directory', about: 'The office, floor by floor', icon: SquareMenu, on: 'lobby' },
  mail: { name: 'Mail room', about: 'What the whole office writes', icon: Mails, on: 'lobby' },
  plaques: { name: 'Plaques', about: 'The completed projects', icon: Medal, on: 'lobby' },
  calendar: { name: 'Calendar', about: 'Routines: small jobs and projects at set times', icon: CalendarClock, on: 'lobby' },
  delivery: { name: 'Delivery table', about: 'Completed projects: accept the result, or ask for a change', icon: PackageCheck, on: 'lobby' },
  door: { name: 'Front door', about: 'Start a new project', icon: DoorOpen, on: 'lobby', narrow: true, needs: 'approve' },
  tray: { name: 'Your tray', about: 'What waits for you', icon: Inbox, on: 'penthouse', narrow: true },
  blueprint: { name: 'Blueprint', about: 'Start a new project', icon: DraftingCompass, on: 'penthouse', narrow: true, needs: 'approve' },
  memory: { name: 'Notebook', about: 'What the office remembers of you', icon: BookUser, on: 'penthouse' },
  meters: { name: 'Meters', about: 'What each project used, and may use', icon: Gauge, on: 'accounting' },
  ledger: { name: 'Ledger', about: 'All usage and cost', icon: BookOpenText, on: 'accounting' },
  drawers: { name: 'Drawers', about: 'The positions: their templates and who holds them', icon: FileUser, on: 'hr' },
  pinboard: { name: 'Pinboard', about: 'The staff asked for', icon: Pin, on: 'hr', narrow: true },
  playbooks: { name: 'Playbooks', about: 'How the office wants a kind of work done', icon: LibraryBig, on: 'library', needs: 'admin' },
  notes: { name: 'Project notes', about: 'What workers wrote down for later', icon: NotebookText, on: 'library' },
  lessons: { name: 'Lessons', about: 'What reviews taught, and the drafts that wait for you', icon: Lightbulb, on: 'library' },
  benches: { name: 'Benches', about: 'How the checks on handed-in work went', icon: FlaskConical, on: 'lab' },
  scoreboard: { name: 'Benchmarks', about: 'How models compare on the same tests', icon: ChartNoAxesColumn, on: 'lab' },
  crates: { name: 'Boxes', about: 'The archived projects', icon: Archive, on: 'archive' },
  cabinets: { name: 'Audit log', about: 'Every event the office recorded, newest first', icon: ShieldCheck, on: 'archive', needs: 'admin' },
  racks: { name: 'Racks', about: 'The backends: where the models run', icon: Server, on: 'engine' },
  control: { name: 'Control panel', about: 'The office’s settings, who may get in, health and log', icon: SlidersHorizontal, on: 'engine' },
  tools: { name: 'Workbench', about: 'The tools that need setting up', icon: Wrench, on: 'engine' },
} as const satisfies Record<string, Thing>;
export type ThingId = keyof typeof THINGS;

export const thing = (id: ThingId): Thing => THINGS[id];
export const isThing = (id: string): id is ThingId => Object.hasOwn(THINGS, id);

/** What is open beside or over the floor. */
export type Opened = { kind: 'person'; id: string; /** To write with them. */ chat?: true } | { kind: 'thing'; id: ThingId; /** Which of them: a project's meter, bench, binder or box, a playbook, a position's drawer, a backend's rack. */ which?: string } | { kind: 'message'; id: string };

/** A thing or someone on a floor to go to, or a message to read there. */
export interface Target {
  floor: string;
  thing?: ThingId;
  message?: string;
  person?: string;
}

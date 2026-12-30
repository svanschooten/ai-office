/**
 * How a state reads: its label, its tone (a semantic color of
 * design/DESIGN.md) and its icon. A state never relies on color alone.
 */
import {
  Activity,
  Atom,
  Award,
  Blocks,
  Briefcase,
  Bug,
  ChartLine,
  Circle,
  CircleCheck,
  CircleOff,
  CircleX,
  Code,
  Cog,
  Construction,
  Crosshair,
  Crown,
  Feather,
  FileText,
  Hourglass,
  Landmark,
  Loader,
  Megaphone,
  Pause,
  PenTool,
  Scale,
  Search,
  Sigma,
  SpellCheck,
  User,
  UserPlus,
  Users,
  type LucideIcon,
} from '@lucide/vue';
import type { OfficeStatus, Project, Task } from '@svanschooten/ai-office-contract';

export type Tone =
  | 'accent'
  | 'accent-2'
  | 'ok'
  | 'warn'
  | 'danger'
  | 'info'
  | 'highlight'
  | 'paused'
  | 'muted';

export interface StateLook {
  label: string;
  tone: Tone;
  icon: LucideIcon;
  /** Shown as working: a pulse (Cyber) or a blinking lamp (Retro). */
  pulse?: boolean;
}

const WORKER: Record<string, StateLook> = {
  working: { label: 'Active', tone: 'ok', icon: Activity, pulse: true },
  idle: { label: 'Idle', tone: 'info', icon: Circle },
  hired: { label: 'Hired', tone: 'info', icon: UserPlus },
  waiting: { label: 'Waiting', tone: 'warn', icon: Hourglass },
  paused: { label: 'Paused', tone: 'paused', icon: Pause },
  terminated: { label: 'Terminated', tone: 'muted', icon: CircleOff },
  // The CEO's, while the office is stopped
  stopped: { label: 'Stopped', tone: 'muted', icon: CircleOff },
};

export function workerLook(status: string | undefined): StateLook {
  return (
    WORKER[status ?? ''] ?? {
      label: status ?? 'Unknown',
      tone: 'muted',
      icon: Circle,
    }
  );
}

const WAITS: Record<string, string> = {
  reply: 'for a reply',
  capacity: 'for a free turn slot',
  sandbox: 'for another sandbox in its project',
  room: 'for room on this PC',
  backend: 'until its backend answers',
  user: 'by you',
};

/** Why someone waits or is paused, to follow their state. */
export const waitLabel = (reason: string): string => WAITS[reason] ?? reason;

/** What waits for room on the PC, and why; nothing of a daemon before 0.8.0. */
export function roomWait(status: OfficeStatus): { count: number; why: string } | undefined {
  const room = status.sandboxes as OfficeStatus['sandboxes'] | undefined;
  if (room === undefined || room.waiting === 0) return undefined;
  const why =
    room.lacks === 'memory'
      ? `${room.freeMemoryMb} MB of memory is free, and ${room.neededMemoryMb} MB is needed`
      : `${room.running} sandbox${room.running === 1 ? ' runs' : 'es run'}`;
  return { count: room.waiting, why: `${why}. They start by themselves once there is room.` };
}

type ProjectStatus = Project['status'];

const PROJECT: Record<ProjectStatus, StateLook> = {
  draft: { label: 'Draft', tone: 'muted', icon: FileText },
  analyzing: { label: 'Analyzing', tone: 'info', icon: Loader, pulse: true },
  proposed: { label: 'Team proposed', tone: 'highlight', icon: Users },
  staffing: { label: 'Staffing', tone: 'info', icon: UserPlus, pulse: true },
  planning: { label: 'Planning', tone: 'info', icon: Loader, pulse: true },
  awaiting_plan_approval: {
    label: 'Plan to approve',
    tone: 'highlight',
    icon: FileText,
  },
  executing: { label: 'Executing', tone: 'ok', icon: Activity, pulse: true },
  completed: { label: 'Completed', tone: 'ok', icon: CircleCheck },
  archived: { label: 'Archived', tone: 'muted', icon: CircleOff },
  paused: { label: 'Paused', tone: 'paused', icon: Pause },
  failed: { label: 'Failed', tone: 'danger', icon: CircleX },
  cancelled: { label: 'Cancelled', tone: 'muted', icon: CircleX },
};

export function projectLook(status: ProjectStatus): StateLook {
  return PROJECT[status];
}

/** Statuses in which a project waits for the user. */
export const AWAITS_USER: readonly ProjectStatus[] = [
  'proposed',
  'awaiting_plan_approval',
];

/** States a project can be called off in: it has not ended. */
export const CANCELLABLE: readonly string[] = [
  'draft', 'analyzing', 'proposed', 'staffing', 'planning', 'awaiting_plan_approval', 'executing', 'paused',
];

/** States in which work goes on or is about to: its folder can't change, as the daemon says too. */
export const UNDER_WAY: readonly string[] = [
  'analyzing', 'proposed', 'staffing', 'planning', 'awaiting_plan_approval', 'executing',
];

const PAUSE_REASONS: Record<string, string> = {
  budget: 'its budget ran out',
  project_manager: 'its project manager was lost',
  recovered_after_crash: 'the daemon restarted while it ran',
  restored: 'the office was restored from a backup',
  office_folder: "its folder reached the office's own",
  text_rule: 'the model of somebody at work on it may not get its text',
};
/** Why a project is paused, after "because"; nothing for one that isn't, or that someone paused. */
export const pausedBecause = ({ status, pauseReason: why }: Pick<Project, 'status' | 'pauseReason'>): string | undefined =>
  status === 'paused' && why ? (PAUSE_REASONS[why] ?? why) : undefined;

/** What helps with a paused project, and what the way to its page is called. */
export const PAUSE_HELPS: Record<string, { hint: string; label: string }> = {
  user: { hint: 'Resume it or call it off on its page.', label: 'Resume or call it off' },
  budget: { hint: 'Raise the limit that ran out, then resume it. Or call it off.', label: 'Raise the budget or call it off' },
  project_manager: { hint: 'Approve the replacement in your inbox, which resumes it. Or call it off.', label: 'Open the project' },
  recovered_after_crash: { hint: 'Check its work, then resume it. Or call it off.', label: 'Resume or call it off' },
  restored: { hint: 'Its files may be newer than the backup. Check them, then resume it. Or call it off.', label: 'Resume or call it off' },
  office_folder: { hint: 'Move its folder out of there with “ai-office project move” on the office’s PC, then resume it. Or call it off.', label: 'Open the project' },
  text_rule: { hint: 'Move that worker to another model, or change which models may get its text, then resume it. Or call it off.', label: 'Open the project' },
};

/** States a project can be archived in. */
export const ENDED: readonly string[] = ['completed', 'failed', 'cancelled'];

/** Statuses in which a project may have a plan to show. */
export const PLANNED: readonly ProjectStatus[] = [
  'awaiting_plan_approval',
  'executing',
  'completed',
  'paused',
  'failed',
];

export const TASK_COLUMNS: { status: Task['status']; label: string; tone: Tone }[] = [
  { status: 'todo', label: 'To do', tone: 'muted' },
  { status: 'ready', label: 'Ready', tone: 'info' },
  { status: 'in_progress', label: 'In progress', tone: 'ok' },
  { status: 'blocked', label: 'Blocked', tone: 'danger' },
  { status: 'review', label: 'Review', tone: 'warn' },
  { status: 'done', label: 'Done', tone: 'ok' },
];

export type Role = 'ceo' | 'project_manager' | 'worker';

export const ROLE: Record<Role, { label: string; tone: Tone; icon: LucideIcon }> = {
  ceo: { label: 'CEO', tone: 'warn', icon: Crown },
  project_manager: { label: 'PM', tone: 'accent', icon: Crosshair },
  worker: { label: 'Worker', tone: 'ok', icon: User },
};

/** The project manager's icon in Retro: a rosette. */
export const RETRO_PM_ICON = Award;

const POSITION_ICONS: Record<string, LucideIcon> = {
  coder: Code,
  tester: Bug,
  architect: Blocks,
  designer: PenTool,
  researcher: Search,
  analyst: ChartLine,
  writer: Feather,
  proofreader: SpellCheck,
  marketer: Megaphone,
  legal: Scale,
  hr: Users,
  economist: Landmark,
  manager: Briefcase,
  math: Sigma,
  physicist: Atom,
  'civil-engineer': Construction,
  'mechanical-engineer': Cog,
};

export function positionIcon(position: string): LucideIcon {
  return POSITION_ICONS[position] ?? User;
}

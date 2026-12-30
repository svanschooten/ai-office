/**
 * Save points (ADR-029): a project's files as they were at a moment, with the
 * status of its tasks, to compare with and to go back to.
 */
import type { TaskStatus } from './tasks';
import type { ProjectId } from './types';

/** Why the office made one: only these moments make one. */
export const SAVE_POINT_REASONS = [
  /** The plan was approved, before any work on it. */
  'start',
  /** The project manager accepted a task. */
  'task',
  /** A checkpoint was reached. */
  'checkpoint',
  'completed',
  /** Before the project went back to another one, so that can be undone. */
  'before_restore',
] as const;
export type SavePointReason = (typeof SAVE_POINT_REASONS)[number];

/** Why a file isn't in a save point, for what a `.gitignore` doesn't say. */
export const LEFT_OUT_REASONS = [
  'large',
  'secret',
  'repository',
  'unreadable',
] as const;
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number];

export interface LeftOut {
  path: string;
  why: LeftOutReason;
}

/** What changes to `.gitignore` files hide from the changes and save points. */
export interface IgnoreChanges {
  /** The `.gitignore` files that are new, changed or gone. */
  changed: string[];
  /** Files that weren't ignored before; of a folder, how many in it. */
  hidden: { path: string; files: number }[];
  /** How many files are hidden, those not in the list included. */
  count: number;
  /** There are more: they weren't all counted. */
  atLeast?: true | undefined;
}

export interface SavePoint {
  /** `S1`, `S2`, … within its project. */
  id: string;
  projectId: ProjectId;
  createdAt: string;
  reason: SavePointReason;
  /** The accepted task, for the reason `task`. */
  taskId?: string | undefined;
  /** The checkpoint reached, for the reason `checkpoint`. */
  checkpoint?: string | undefined;
  /** The save point gone back to, for the reason `before_restore`. */
  restored?: string | undefined;
  /** How many files it has. */
  files: number;
  /** What it doesn't have; the first ones of `leftOutCount`. */
  leftOut: LeftOut[];
  leftOutCount: number;
  /** Since the first save point; unset without a change. */
  ignored?: IgnoreChanges | undefined;
  /** Why it could not be made: it can't be compared with or gone back to. */
  error?: string | undefined;
}

export interface FileChange {
  path: string;
  change: 'added' | 'changed' | 'removed';
  /** Lines; both unset for a file that isn't text. */
  added?: number | undefined;
  removed?: number | undefined;
}

/** What changed between two save points, or since one. */
export interface FileChanges {
  from: string;
  /** Unset for the files as they are now. */
  to?: string | undefined;
  /** The first ones of `count`. */
  files: FileChange[];
  count: number;
  /** Lines, over all files. */
  added: number;
  removed: number;
  /** The changes as text, when asked for. */
  patch?: string | undefined;
  /** The text was asked for, and is too long to give. */
  patchTooLarge?: true | undefined;
  /** Not with `file`, nor between two when `from` isn't the first. */
  ignored?: IgnoreChanges | undefined;
}

/** A task whose status changes when the project goes back. */
export interface TaskReturn {
  id: string;
  title: string;
  from: TaskStatus;
  to: TaskStatus;
}

/** What going back to a save point does. */
export interface RestorePreview {
  savePoint: SavePoint;
  /** From how the files are now to how they were. */
  changes: FileChanges;
  tasks: TaskReturn[];
  /**
   * Files that weren't in the save point because they were left out of it, and
   * so stay as they are: the first ones of `staysCount`.
   */
  stays: string[];
  staysCount: number;
  /** Files that aren't saved, in the way of those that come back. */
  blocked: string[];
  /** Give it to go back: refused when something changed since. */
  version: string;
}

export interface Restored {
  savePoint: SavePoint;
  /** Made beforehand; going back to it undoes this. */
  before: SavePoint;
  /** How many files changed. */
  files: number;
  tasks: TaskReturn[];
}

/** What a folder of a project holds, without what a save point leaves out. */
export interface FolderEntry {
  /** From the project's folder. */
  path: string;
  type: 'folder' | 'file' | 'link';
  /** In bytes; only of a file. */
  size?: number | undefined;
}

export interface FolderListing {
  /** Empty for the project's own. */
  folder: string;
  /** The save point; unset for the files as they are now. */
  at?: string | undefined;
  /** Folders first; the first ones of `count`. */
  entries: FolderEntry[];
  count: number;
  /** What is there and not shown, for what a `.gitignore` doesn't say. */
  leftOut: LeftOut[];
}

/** A file to read; it is what a worker wrote. */
export interface FileText {
  path: string;
  at?: string | undefined;
  size: number;
  /** Unset for a file that is too long, or isn't text. */
  text?: string | undefined;
  why?: 'large' | 'binary' | 'link' | undefined;
}

export interface FileDownload {
  /** To save it under. */
  name: string;
  size: number;
  /** In base64: the bytes as they are. */
  content: string;
}

/** Which files: those of a save point, or as they are now. */
export interface FilesAt {
  at?: string | undefined;
}

export interface SavePointService {
  list(projectId: ProjectId): Promise<SavePoint[]>;
  changes(
    projectId: ProjectId,
    options: {
      /** The first save point when unset. */
      from?: string | undefined;
      /** The files as they are now when unset. */
      to?: string | undefined;
      /** Only this file. */
      file?: string | undefined;
      patch?: boolean | undefined;
    }
  ): Promise<FileChanges>;
  preview(projectId: ProjectId, id: string): Promise<RestorePreview>;
  folder(
    projectId: ProjectId,
    options: FilesAt & { folder?: string | undefined }
  ): Promise<FolderListing>;
  text(
    projectId: ProjectId,
    options: FilesAt & { path: string }
  ): Promise<FileText>;
  download(
    projectId: ProjectId,
    options: FilesAt & { path: string }
  ): Promise<FileDownload>;
  /** The changes as a file for `git apply`. */
  downloadChanges(
    projectId: ProjectId,
    options: {
      from?: string | undefined;
      to?: string | undefined;
      file?: string | undefined;
    }
  ): Promise<FileDownload>;
}

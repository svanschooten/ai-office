/**
 * Save points (ADR-029): a project's files and board at the moments that
 * matter, to see what changed since, and to go back.
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  AIOfficeError,
  ConflictError,
  NotFoundError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type {
  FileChange,
  FileChanges,
  FileDownload,
  FileText,
  FolderListing,
  LeftOut,
  IgnoreChanges,
  RestorePreview,
  Restored,
  SavePoint,
  SavePointReason,
  SavePointService,
  TaskReturn,
} from '@svanschooten/ai-office-core/save-points';
import type { Project, ProjectId } from '@svanschooten/ai-office-core/types';
import type { OfficeDatabase } from '../../store/office-database';
import type { SavePointRecord } from '../../store/repositories/save-points';
import { emitSafely } from '../event-bus';
import { boardAt, returning } from '../tasks/take-back';
import {
  MAX_PATCH_BYTES,
  SavedFolder,
  type FileLimits,
  type HeldFiles,
  type SavedEntry,
  type SavedFiles,
} from './files';

/** The most save points a project keeps, next to its first. */
export const MAX_SAVE_POINTS = 100;
/** The most files one answer names. */
export const MAX_LISTED = 1000;
const MAX_LEFT_OUT = 100;

export interface SavePointsDeps {
  /** The office's folder for them; one repository per project in it. */
  folder: string;
  database: OfficeDatabase;
  events: EventSink;
  project: (id: ProjectId) => Project | undefined;
  /** The board follows the files. */
  takeBack: (
    projectId: ProjectId,
    point: SavePointRecord
  ) => Promise<TaskReturn[]>;
  /** A `.gitignore` changed since the save point before. */
  ignoreChanged?:
    | ((
        projectId: ProjectId,
        changed: string[],
        point: SavePoint
      ) => Promise<void>)
    | undefined;
  limits?: Partial<FileLimits> | undefined;
  /** Next to the first; for tests. */
  keep?: number | undefined;
}

/** The files of a project at its first save point, and now. */
export interface ProjectWork {
  tree: string;
  changes: FileChange[];
  leftOut: LeftOut[];
  /** Write some of them in a folder, as they were or are. */
  layOut: (
    files: readonly string[],
    to: string,
    at: 'start' | 'now'
  ) => Promise<void>;
}

interface Made {
  reason: SavePointReason;
  taskId?: string | undefined;
  checkpoint?: string | undefined;
  restored?: string | undefined;
}

/** The state key of a project that is going back. */
const restoringKey = (projectId: ProjectId) => `restoring:${projectId}`;

const shown = ({
  id,
  projectId,
  createdAt,
  reason,
  taskId,
  checkpoint,
  restored,
  files,
  leftOut,
  leftOutCount,
  ignored,
  error,
}: SavePointRecord): SavePoint => ({
  id,
  projectId,
  createdAt,
  reason,
  taskId,
  checkpoint,
  restored,
  files,
  leftOut,
  leftOutCount,
  ignored,
  error,
});

const sum = (files: readonly FileChange[], of: 'added' | 'removed') =>
  files.reduce((total, file) => total + (file[of] ?? 0), 0);

export class SavePoints implements SavePointService {
  private readonly folders = new Map<ProjectId, SavedFolder>();
  private closed = false;

  constructor(private readonly deps: SavePointsDeps) {}

  /**
   * Save a project as it is now. Never fails: work goes on without, and the
   * list says why there is none.
   */
  async save(projectId: ProjectId, made: Made): Promise<void> {
    if (this.closed || this.deps.project(projectId) === undefined) return;
    try {
      await this.saved(projectId).alone(async () => {
        if (this.closed) return;
        let files: SavedFiles | string;
        try {
          files = await this.now(projectId);
        } catch (error) {
          files = errorMessage(error);
          Logger.warn(`Could not save the files of project ${projectId}`, {
            error: files,
          });
        }
        await this.add(projectId, made, files);
      });
    } catch (error) {
      Logger.warn(`Could not make a save point of project ${projectId}`, {
        error: errorMessage(error),
      });
    }
  }

  async list(projectId: ProjectId): Promise<SavePoint[]> {
    return (await this.points.list(projectId)).map(shown);
  }

  async changes(
    projectId: ProjectId,
    options: Parameters<SavePointService['changes']>[1]
  ): Promise<FileChanges> {
    return this.compare(projectId, options, async (folder, from, to) => ({
      ...(await this.between(folder, from, to, options)),
      ignored: options.file === undefined ? await to.ignored() : undefined,
    }));
  }

  async downloadChanges(
    projectId: ProjectId,
    options: Parameters<SavePointService['downloadChanges']>[1]
  ): Promise<FileDownload> {
    return this.compare(projectId, options, async (folder, from, to) => {
      const patch = await folder.wholePatch(from.tree!, to.tree, options.file);
      if (patch === undefined) {
        throw new ConflictError(
          'The changes are too large for one patch. Choose a file, or save points closer together.'
        );
      }
      return downloadOf(`${from.id}-${to.id ?? 'now'}.patch`, patch);
    });
  }

  /**
   * What the project did to its files: at the first save point and now, held
   * still while `use` looks. For the user's own git.
   */
  async work<T>(
    projectId: ProjectId,
    use: (work: ProjectWork) => Promise<T>
  ): Promise<T> {
    return this.compare(
      projectId,
      {},
      async (folder, from, { tree, leftOut }) =>
        use({
          tree,
          changes: await folder.changes(from.tree!, tree),
          leftOut: leftOut ?? [],
          layOut: (files, to, at) =>
            folder.layOut(at === 'start' ? from.tree! : tree, files, to),
        })
    );
  }

  async folder(
    projectId: ProjectId,
    { folder: name = '', at }: Parameters<SavePointService['folder']>[1]
  ): Promise<FolderListing> {
    return this.files(projectId, at, async (saved, { id, tree, leftOut }) => {
      const within = name === '' ? '' : `${name}/`;
      const entries = await saved.entries(tree, within);
      const hidden = leftOut.filter(
        file =>
          file.path.startsWith(within) &&
          !file.path.slice(within.length, -1).includes('/')
      );
      if (name !== '' && entries.length === 0 && hidden.length === 0) {
        throw new NotFoundError('Folder', name);
      }
      entries.sort(
        (a, b) =>
          Number(b.type === 'folder') - Number(a.type === 'folder') ||
          a.path.localeCompare(b.path)
      );
      return {
        folder: name,
        at: id,
        entries: entries
          .slice(0, MAX_LISTED)
          .map(({ path: file, type, size }) => ({ path: file, type, size })),
        count: entries.length,
        leftOut: hidden.slice(0, MAX_LEFT_OUT),
      };
    });
  }

  async text(
    projectId: ProjectId,
    { path: file, at }: Parameters<SavePointService['text']>[1]
  ): Promise<FileText> {
    return this.files(projectId, at, async (saved, { id, tree }) => {
      const { type, size = 0, id: blob } = await fileAt(saved, tree, file);
      const about = { path: file, at: id, size };
      if (type === 'link') return { ...about, why: 'link' };
      if (size > MAX_PATCH_BYTES) return { ...about, why: 'large' };
      const text = textOf(await saved.content(blob));
      return text === undefined
        ? { ...about, why: 'binary' }
        : { ...about, text };
    });
  }

  async download(
    projectId: ProjectId,
    { path: file, at }: Parameters<SavePointService['download']>[1]
  ): Promise<FileDownload> {
    return this.files(projectId, at, async (saved, { tree }) => {
      const { type, id } = await fileAt(saved, tree, file);
      if (type === 'link') {
        throw new ConflictError(
          `${file} is a link: download the file it leads to`
        );
      }
      return downloadOf(path.posix.basename(file), await saved.content(id));
    });
  }

  /** The files as they are now, also when there is no save point yet. */
  private async now(projectId: ProjectId): Promise<SavedFiles> {
    const { length } = await this.points.list(projectId);
    return this.saved(projectId).save(length === 0);
  }

  /** Read the files of a save point, or those of now without making one. */
  private async files<T>(
    projectId: ProjectId,
    at: string | undefined,
    read: (
      folder: SavedFolder,
      files: { id?: string | undefined; tree: string; leftOut: LeftOut[] }
    ) => Promise<T>
  ): Promise<T> {
    const point =
      at === undefined
        ? undefined
        : pick(await this.points.list(projectId), at);
    const folder = this.saved(projectId);
    return folder.alone(async () =>
      read(
        folder,
        point === undefined
          ? await this.now(projectId)
          : { id: point.id, tree: point.tree!, leftOut: point.leftOut }
      )
    );
  }

  private async compare<T>(
    projectId: ProjectId,
    options: { from?: string | undefined; to?: string | undefined },
    look: (
      folder: SavedFolder,
      from: SavePointRecord,
      to: {
        id?: string | undefined;
        tree: string;
        /** What changes to `.gitignore` hide of it. */
        ignored: () => Promise<IgnoreChanges | undefined>;
        /** For the files as they are now. */
        leftOut?: LeftOut[] | undefined;
      }
    ) => Promise<T>
  ): Promise<T> {
    const all = await this.points.list(projectId);
    const usable = all.filter(point => point.tree !== undefined);
    const from =
      options.from === undefined ? usable[0] : pick(all, options.from);
    if (from === undefined) {
      throw new ConflictError(
        all[0]?.error === undefined
          ? 'The project has no save points yet: the first is made when you approve its plan'
          : `The project has no save points: ${all[0].error}`
      );
    }
    const to = options.to === undefined ? undefined : pick(all, options.to);
    const folder = this.saved(projectId);
    return folder.alone(async () => {
      const first = from === usable[0];
      if (to !== undefined) {
        // It was looked at when that save point was made, since the first
        const ignored = () => Promise.resolve(first ? to.ignored : undefined);
        return look(folder, from, { id: to.id, tree: to.tree!, ignored });
      }
      const now = await folder.save();
      const ignored = () => folder.ignoreChanges(heldBy(from), now);
      return look(folder, from, {
        tree: now.tree,
        ignored,
        leftOut: now.leftOut,
      });
    });
  }

  async preview(projectId: ProjectId, id: string): Promise<RestorePreview> {
    const point = pick(await this.points.list(projectId), id);
    const folder = this.saved(projectId);
    return folder.alone(async () => {
      const { tree } = await folder.save();
      return this.look(folder, point, tree);
    });
  }

  /**
   * Bring the files and the board back. The caller sees to it that nobody is
   * at work in the project.
   */
  async restore(
    projectId: ProjectId,
    id: string,
    version: string
  ): Promise<Restored> {
    const point = pick(await this.points.list(projectId), id);
    const folder = this.saved(projectId);
    return folder.alone(async () => {
      const now = await folder.save();
      const seen = await this.look(folder, point, now.tree);
      if (seen.version !== version) {
        throw new ConflictError(
          'The files or tasks changed since you were shown what going back does. Look at it again, then decide.'
        );
      }
      if (seen.changes.count === 0 && seen.tasks.length === 0) {
        throw new ConflictError(
          `The project is as it was at ${point.id} already`
        );
      }
      requireClear(seen.blocked);
      await folder.requireWritable(now.tree, heldBy(point));
      const before = await this.add(
        projectId,
        { reason: 'before_restore', restored: point.id },
        now
      );
      return this.goBack(folder, point, now.tree, before, seen.changes.count);
    });
  }

  /**
   * Finish what the office was stopped in: the user agreed to it, and the
   * files can be half back while the board isn't. For the start, before any
   * turn runs.
   */
  async finishRestoring(projects: readonly Project[]): Promise<void> {
    for (const { id: projectId } of projects) {
      const { state } = this.deps.database;
      const id = await state.get(restoringKey(projectId));
      if (id === undefined || id === '') continue;
      try {
        const all = await this.points.list(projectId);
        const point = pick(all, id);
        const folder = this.saved(projectId);
        await folder.alone(async () => {
          const now = await folder.save();
          const { tree } = now;
          // The user may have changed files while the office was down
          const before = await this.add(
            projectId,
            { reason: 'before_restore', restored: point.id },
            now
          );
          const stays = await folder.staying(tree, heldBy(point));
          const files = await folder.changes(tree, point.tree!);
          requireClear(await folder.blocked(tree, point.tree!));
          await folder.requireWritable(tree, heldBy(point));
          await this.goBack(
            folder,
            point,
            tree,
            before,
            files.length - stays.length,
            true
          );
        });
        Logger.info(`Project ${projectId} went back to ${id}, as was begun`);
      } catch (error) {
        // Not tried for ever: the save point before it is still there
        await state.set(restoringKey(projectId), '');
        Logger.error(`Project ${projectId} could not go back to ${id}`, {
          error: errorMessage(error),
        });
      }
    }
  }

  /** Remove those of a project that is deleted. */
  async forget(projectId: ProjectId): Promise<void> {
    await this.saved(projectId).alone(() =>
      fs.promises.rm(this.repository(projectId), {
        recursive: true,
        force: true,
      })
    );
    this.folders.delete(projectId);
  }

  /** Make no more, and wait for what is being saved. */
  async close(): Promise<void> {
    this.closed = true;
    for (const folder of this.folders.values()) folder.stopTidying();
    await Promise.all(
      [...this.folders.values()].map(folder => folder.alone(async () => {}))
    );
  }

  private get points() {
    return this.deps.database.savePoints;
  }

  private repository(projectId: ProjectId): string {
    return path.join(this.deps.folder, `${projectId}.git`);
  }

  private saved(projectId: ProjectId): SavedFolder {
    let folder = this.folders.get(projectId);
    if (folder === undefined) {
      folder = new SavedFolder(
        this.repository(projectId),
        () => {
          const root = this.deps.project(projectId)?.rootDirectory;
          if (root === undefined || root === '') {
            throw new NotFoundError('Project', projectId);
          }
          return root;
        },
        this.deps.limits
      );
      this.folders.set(projectId, folder);
    }
    return folder;
  }

  private async goBack(
    folder: SavedFolder,
    point: SavePointRecord,
    now: string,
    before: SavePoint,
    files: number,
    again = false
  ): Promise<Restored> {
    const { projectId } = point;
    const { state } = this.deps.database;
    await state.set(restoringKey(projectId), point.id);
    let tasks: TaskReturn[];
    try {
      await folder.restore(now, heldBy(point), again);
      tasks = await this.deps.takeBack(projectId, point);
    } catch (error) {
      throw new AIOfficeError(
        `Going back to ${point.id} did not finish, so files and tasks can be partly back. How the files were is save point ${before.id}. What went wrong: ${errorMessage(error)}`
      );
    } finally {
      // Only a stop leaves it. After an error the user decides, and may go
      // on with the project: it must not go back by itself later
      await state.set(restoringKey(projectId), '');
    }
    emitSafely(this.deps.events, {
      type: 'project.restored',
      actor: 'user',
      projectId,
      data: {
        savePoint: point.id,
        before: before.id,
        tasks: tasks.map(task => task.id),
      },
    });
    return { savePoint: shown(point), before, files, tasks };
  }

  private async look(
    folder: SavedFolder,
    point: SavePointRecord,
    now: string
  ): Promise<RestorePreview> {
    const { projectId } = point;
    const stays = await folder.staying(now, heldBy(point));
    const tasks = returning(
      await this.deps.database.tasks.list(projectId),
      point.board
    );
    return {
      savePoint: shown(point),
      changes: await this.between(
        folder,
        { id: point.id, tree: now },
        { id: point.id, tree: point.tree! },
        {},
        new Set(stays)
      ),
      stays: stays.slice(0, MAX_LISTED),
      staysCount: stays.length,
      tasks,
      blocked: await folder.blocked(now, point.tree!),
      version: createHash('sha256')
        .update(JSON.stringify([now, point.id, tasks]))
        .digest('hex')
        .slice(0, 16),
    };
  }

  private async between(
    folder: SavedFolder,
    from: { id: string; tree?: string | undefined },
    to: { id?: string | undefined; tree: string },
    { file, patch }: { file?: string | undefined; patch?: boolean | undefined },
    /** Not named among them. */
    stays: ReadonlySet<string> = new Set()
  ): Promise<FileChanges> {
    const files = (await folder.changes(from.tree!, to.tree, file)).filter(
      ({ path: name }) => !stays.has(name)
    );
    const text =
      patch === true
        ? await folder.patch(from.tree!, to.tree, file)
        : undefined;
    return {
      from: from.id,
      to: to.id,
      files: files.slice(0, MAX_LISTED),
      count: files.length,
      added: sum(files, 'added'),
      removed: sum(files, 'removed'),
      ...(patch !== true
        ? {}
        : text === undefined
          ? { patchTooLarge: true }
          : { patch: text }),
    };
  }

  /** What is hidden since the first one; a save point is made without it, too. */
  private async ignored(
    folder: SavedFolder,
    first: SavePointRecord,
    files: SavedFiles
  ): Promise<IgnoreChanges | undefined> {
    try {
      return await folder.ignoreChanges(heldBy(first), files);
    } catch (error) {
      Logger.warn(`Could not see what .gitignore hides in ${first.projectId}`, {
        error: errorMessage(error),
      });
      return undefined;
    }
  }

  private async tellOfRules(
    folder: SavedFolder,
    before: readonly SavePointRecord[],
    point: SavePointRecord,
    files: SavedFiles
  ): Promise<void> {
    const { ignoreChanged } = this.deps;
    const last = before.at(-1);
    if (ignoreChanged === undefined || last === undefined) return;
    // Going back changed them for the user, who asked for that
    const since = before.find(p => p.id === last.restored) ?? last;
    try {
      const changed = await folder.changedRules(heldBy(since), files);
      if (changed.length > 0) {
        await ignoreChanged(point.projectId, changed, shown(point));
      }
    } catch (error) {
      Logger.warn(`Could not compare .gitignore in ${point.projectId}`, {
        error: errorMessage(error),
      });
    }
  }

  /** Record a save point, and drop the oldest when there are too many. */
  private async add(
    projectId: ProjectId,
    { reason, taskId, checkpoint, restored }: Made,
    saved: SavedFiles | string
  ): Promise<SavePoint> {
    const folder = this.saved(projectId);
    const files = typeof saved === 'string' ? undefined : saved;
    const number = await this.points.nextNumber(projectId);
    const before = (await this.points.list(projectId)).filter(
      p => p.tree !== undefined
    );
    const point: SavePointRecord = {
      id: `S${number}`,
      number,
      projectId,
      createdAt: new Date().toISOString(),
      reason,
      taskId,
      checkpoint,
      restored,
      tree: files?.tree,
      files: files?.files ?? 0,
      leftOut: files?.leftOut.slice(0, MAX_LEFT_OUT) ?? [],
      leftOutCount: files?.leftOut.length ?? 0,
      ignored:
        files === undefined || before[0] === undefined
          ? undefined
          : await this.ignored(folder, before[0], files),
      board: boardAt(await this.deps.database.tasks.list(projectId)),
      error: typeof saved === 'string' ? saved : undefined,
    };
    // Held first: a save point in the list always has its files
    if (files !== undefined) {
      point.modes = (await folder.hold(point.id, files)).modes;
    }
    await this.points.add(point);
    if (files !== undefined) {
      if (checkpoint !== undefined) {
        await this.deps.database.checkpoints.setSavePoint(
          projectId,
          checkpoint,
          point.id
        );
      }
      emitSafely(this.deps.events, {
        type: 'project.saved',
        actor: 'system',
        projectId,
        data: { savePoint: point.id, reason },
      });
      if (reason !== 'before_restore') {
        await this.tellOfRules(folder, before, point, files);
      }
    }
    const all = await this.points.list(projectId);
    const first = all.find(p => p.tree !== undefined);
    const rest = all.filter(p => p !== first && p.id !== restored);
    const keep = this.deps.keep ?? MAX_SAVE_POINTS;
    for (const old of rest.slice(0, Math.max(0, rest.length - keep))) {
      await this.points.remove(projectId, old.number);
      if (old.tree !== undefined) await folder.release(old.id);
    }
    // After this, with nobody waiting for it
    if (files !== undefined) {
      folder
        .alone(() => folder.tidy())
        .catch((error: unknown) => {
          Logger.warn(`Could not pack the save points of ${projectId}`, {
            error: errorMessage(error),
          });
        });
    }
    return shown(point);
  }
}

async function fileAt(
  saved: SavedFolder,
  tree: string,
  file: string
): Promise<SavedEntry> {
  const [entry] = await saved.entries(tree, file);
  if (entry === undefined || entry.type === 'folder') {
    throw new NotFoundError('File', file);
  }
  return entry;
}

const downloadOf = (name: string, data: Buffer): FileDownload => ({
  name,
  size: data.length,
  content: data.toString('base64'),
});

/** Undefined for what isn't text in UTF-8. */
function textOf(data: Buffer): string | undefined {
  if (data.includes(0)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return undefined;
  }
}

/** The files of one that `pick` gave. */
const heldBy = ({ tree, modes }: SavePointRecord): HeldFiles => ({
  tree: tree!,
  modes: modes!,
});

/** A save point that can be used, by its id. */
function pick(points: readonly SavePointRecord[], id: string): SavePointRecord {
  const found = points.find(p => p.id === id.toUpperCase());
  if (found === undefined) throw new NotFoundError('Save point', id);
  if (found.tree === undefined) {
    throw new ConflictError(
      `${found.id} has no files: ${found.error ?? 'they could not be saved'}`
    );
  }
  return found;
}

function requireClear(blocked: readonly string[]): void {
  if (blocked.length === 0) return;
  const named = blocked.slice(0, 5).join(', ');
  const more = blocked.length > 5 ? ` and ${blocked.length - 5} more` : '';
  throw new ConflictError(
    `These files are not saved, and in the way of files that come back: ${named}${more}. Move them elsewhere first.`
  );
}

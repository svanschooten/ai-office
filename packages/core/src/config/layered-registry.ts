/**
 * Files of one kind from three folders: the package's, the user's (under
 * `~/.ai-office/`) and a project's (under `<project>/.ai-office/`), each
 * overriding the one before by id. Watched folders are reloaded as files
 * change; a file that stops being valid keeps its previous version.
 *
 * Position templates and playbooks are both kept this way; a
 * `LayeredKind` says how one kind is read.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../logger';
import {
  ConfigurationError,
  ConflictError,
  ValidationError,
  errorMessage,
} from '../errors';
import { newId } from '../ids';
import { watchFolder } from './watch';

/** Where a file comes from; a later level overrides an earlier one. */
export type LayerLevel = 'builtin' | 'user' | 'project';

/** A valid file, as it is now. */
export interface LayeredEntry<T> {
  config: T;
  /** A hash of its content: workers keep the one they were hired with. */
  version: string;
  level: LayerLevel;
  /** The file it was read from; empty for one made in code. */
  file: string;
  /** Things that are allowed but probably wrong. */
  warnings: string[];
}

export interface LayeredFolders {
  builtin: string;
  user: string;
}

export interface LayeredChange {
  id: string;
  level: LayerLevel;
  /** Unset when the file was removed. */
  version?: string | undefined;
  projectRoot?: string | undefined;
}

/** A valid file that another of the same folder overrides by id. */
export interface ShadowedFile {
  file: string;
  level: LayerLevel;
  /** Which file is used instead. */
  error: string;
}

export interface InvalidFile {
  file: string;
  level: LayerLevel;
  error: string;
  /** Of the file's content, so each broken edit is reported once. */
  hash: string;
  projectRoot?: string | undefined;
}

/** How files of one kind are found, read and saved. */
export interface LayeredKind<T> {
  /** For logs, e.g. "position template". */
  name: string;
  /** The field a validation error names, e.g. "template". */
  field: string;
  /** The folder in a project that holds them. */
  projectDir(projectRoot: string): string;
  isFile(name: string): boolean;
  /** The name a new file with this id is saved under. */
  fileName(id: string): string;
  maxBytes: number;
  /** Parse and validate one file; throws when it isn't valid. */
  parse(source: string): { config: T; warnings: string[] };
  idOf(config: T): string;
  version(config: T): string;
  /** Throws for one that may be read, but not saved. */
  checkSave?(config: T): void;
}

/** One folder's files, by file name. */
class Folder<T> {
  readonly entries = new Map<string, LayeredEntry<T>>();
  readonly invalid = new Map<string, InvalidFile>();
  watcher: { close(): Promise<void> } | undefined;

  constructor(
    readonly dir: string,
    readonly level: LayerLevel,
    readonly projectRoot?: string
  ) {}

  /** The folder's entry per id; a later file name wins. */
  byId(idOf: (config: T) => string): Map<string, LayeredEntry<T>> {
    const result = new Map<string, LayeredEntry<T>>();
    for (const file of Array.from(this.entries.keys()).sort()) {
      const entry = this.entries.get(file)!;
      result.set(idOf(entry.config), entry);
    }
    return result;
  }
}

export class LayeredRegistry<T> {
  private readonly shared: Folder<T>[];
  private readonly projects = new Map<string, Folder<T>>();
  private readonly changeListeners = new Set<(c: LayeredChange) => void>();
  private readonly invalidListeners = new Set<(i: InvalidFile) => void>();
  private watching = false;

  constructor(
    folders: LayeredFolders,
    protected readonly kind: LayeredKind<T>
  ) {
    this.shared = [
      new Folder<T>(folders.builtin, 'builtin'),
      new Folder<T>(folders.user, 'user'),
    ];
    for (const folder of this.shared) this.load(folder);
  }

  /** The folder the user's own files are saved in. */
  get userDir(): string {
    return this.shared[1]!.dir;
  }

  find(id: string, projectRoot?: string): LayeredEntry<T> | undefined {
    return this.merged(projectRoot).get(id);
  }

  /** The effective entries, by id. */
  entries(projectRoot?: string): LayeredEntry<T>[] {
    const idOf = (entry: LayeredEntry<T>) => this.kind.idOf(entry.config);
    return Array.from(this.merged(projectRoot).values()).sort((a, b) =>
      idOf(a).localeCompare(idOf(b))
    );
  }

  /** Files that are invalid now. */
  invalidFiles(projectRoot?: string): InvalidFile[] {
    return this.folders(projectRoot).flatMap(f =>
      Array.from(f.invalid.values())
    );
  }

  /**
   * Valid files that are not used: another file in the same folder has
   * their id, and the later file name wins.
   */
  shadowedFiles(projectRoot?: string): ShadowedFile[] {
    return this.folders(projectRoot).flatMap(folder => {
      const used = folder.byId(c => this.kind.idOf(c));
      return Array.from(folder.entries.values()).flatMap(entry => {
        const id = this.kind.idOf(entry.config);
        const winner = used.get(id);
        return winner === undefined || winner === entry
          ? []
          : [
              {
                file: entry.file,
                level: folder.level,
                error: `Not used: ${winner.file} has the same id, ${id}, and is used instead`,
              },
            ];
      });
    });
  }

  onChange(listener: (change: LayeredChange) => void): void {
    this.changeListeners.add(listener);
  }

  /** Told of invalid files; also of the ones found so far. */
  onInvalid(listener: (invalid: InvalidFile) => void): void {
    this.invalidListeners.add(listener);
    const all = [...this.shared, ...this.projects.values()];
    for (const folder of all) {
      for (const invalid of folder.invalid.values()) listener(invalid);
    }
  }

  /** Reload files as they change. */
  watch(): void {
    if (this.watching) return;
    this.watching = true;
    for (const folder of [...this.shared, ...this.projects.values()]) {
      this.watchOne(folder);
    }
  }

  /**
   * Validate a file and write it to the user's folder, or a project's.
   * An existing one with the id is only replaced with `overwrite`.
   */
  save(
    source: string,
    options: { projectRoot?: string; overwrite?: boolean } = {}
  ): LayeredEntry<T> {
    let parsed: { config: T; warnings: string[] };
    try {
      parsed = this.kind.parse(source);
    } catch (error) {
      throw new ValidationError(
        this.kind.field,
        errorMessage(error),
        error instanceof ConfigurationError ? error.details : undefined
      );
    }
    this.kind.checkSave?.(parsed.config);
    const id = this.kind.idOf(parsed.config);
    const folder =
      options.projectRoot === undefined
        ? this.shared[1]!
        : this.project(options.projectRoot);
    if (!isPlainPath(folder)) {
      throw new ValidationError(
        this.kind.field,
        `${folder.dir} is a symlink or out of reach`
      );
    }
    this.load(folder);
    const existing = folder.byId(c => this.kind.idOf(c)).get(id);
    const file =
      existing?.file ?? path.join(folder.dir, this.kind.fileName(id));
    const taken = existing !== undefined || fs.existsSync(file);
    if (taken && options.overwrite !== true) {
      throw new ConflictError(`A ${this.kind.name} already exists at ${file}`);
    }
    fs.mkdirSync(folder.dir, { recursive: true });
    // Renamed into place: never read half written, and never through a link
    const temp = `${file}.${newId()}.tmp`;
    fs.writeFileSync(temp, source, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(temp, file);
    if (this.watching) this.watchOne(folder);
    this.load(folder);
    return folder.byId(c => this.kind.idOf(c)).get(id)!;
  }

  /** Read every loaded folder again now. */
  refresh(): void {
    for (const folder of [...this.shared, ...this.projects.values()]) {
      this.load(folder);
    }
  }

  release(projectRoot: string): void {
    const key = path.resolve(projectRoot);
    const folder = this.projects.get(key);
    this.projects.delete(key);
    void folder?.watcher?.close();
  }

  async close(): Promise<void> {
    this.watching = false;
    const all = [...this.shared, ...this.projects.values()];
    await Promise.all(
      all.map(async folder => {
        const watcher = folder.watcher;
        folder.watcher = undefined;
        await watcher?.close();
      })
    );
  }

  private merged(projectRoot?: string): Map<string, LayeredEntry<T>> {
    const result = new Map<string, LayeredEntry<T>>();
    for (const folder of this.folders(projectRoot)) {
      for (const [id, entry] of folder.byId(c => this.kind.idOf(c))) {
        result.set(id, entry);
      }
    }
    return result;
  }

  private folders(projectRoot?: string): Folder<T>[] {
    return projectRoot === undefined || projectRoot === ''
      ? this.shared
      : [...this.shared, this.project(projectRoot)];
  }

  /** A project's folder, loaded when first asked for. */
  private project(projectRoot: string): Folder<T> {
    const key = path.resolve(projectRoot);
    let folder = this.projects.get(key);
    if (folder === undefined) {
      folder = new Folder<T>(this.kind.projectDir(key), 'project', key);
      this.projects.set(key, folder);
      this.load(folder);
      if (this.watching) this.watchOne(folder);
    }
    return folder;
  }

  private watchOne(folder: Folder<T>): void {
    if (folder.watcher !== undefined) return;
    // The package's own folder always exists; the others are made so they
    // can be watched, but never inside a project that is gone
    if (!fs.existsSync(folder.dir)) {
      const parent = folder.projectRoot ?? path.dirname(folder.dir);
      if (folder.level === 'builtin' || !fs.existsSync(parent)) return;
      if (!isPlainPath(folder)) return;
      try {
        fs.mkdirSync(folder.dir, { recursive: true });
      } catch (error) {
        // Such as a project of another user. The rest of the office goes on
        Logger.warn(
          `Changes to the ${this.kind.name} files of ${parent} are not seen: ${errorMessage(error)}`
        );
        return;
      }
    }
    folder.watcher = watchFolder(
      folder.dir,
      name => this.kind.isFile(name),
      () => this.load(folder)
    );
  }

  /** Read a folder, swapping in what changed and is valid. */
  private load(folder: Folder<T>): void {
    const files = this.files(folder);
    const before = folder.byId(c => this.kind.idOf(c));
    for (const file of Array.from(folder.entries.keys())) {
      if (!files.includes(file)) folder.entries.delete(file);
    }
    for (const file of Array.from(folder.invalid.keys())) {
      if (!files.includes(file)) folder.invalid.delete(file);
    }
    for (const file of files) this.loadFile(folder, file);
    this.announce(folder, before);
  }

  private loadFile(folder: Folder<T>, file: string): void {
    const full = path.join(folder.dir, file);
    let source = '';
    try {
      source = readLayered(full, folder.level, this.kind);
      const { config, warnings } = this.kind.parse(source);
      const version = this.kind.version(config);
      folder.invalid.delete(file);
      if (folder.entries.get(file)?.version === version) return;
      for (const warning of warnings) {
        Logger.warn(`${capitalized(this.kind.name)} ${full}: ${warning}`);
      }
      folder.entries.set(file, {
        config,
        version,
        level: folder.level,
        file: full,
        warnings,
      });
    } catch (error) {
      const message = errorMessage(error);
      const hash = createHash('sha256')
        .update(source || message)
        .digest('hex')
        .slice(0, 16);
      if (folder.invalid.get(file)?.hash === hash) return;
      const invalid: InvalidFile = {
        file: full,
        level: folder.level,
        error: message,
        hash,
        projectRoot: folder.projectRoot,
      };
      folder.invalid.set(file, invalid);
      Logger.warn(`Skipping invalid ${this.kind.name} ${full}`, {
        error: message,
        keeps: folder.entries.has(file) ? 'the previous version' : undefined,
      });
      for (const listener of this.invalidListeners) listener(invalid);
    }
  }

  private announce(
    folder: Folder<T>,
    before: Map<string, LayeredEntry<T>>
  ): void {
    const after = folder.byId(c => this.kind.idOf(c));
    const ids = new Set([...before.keys(), ...after.keys()]);
    for (const id of ids) {
      const version = after.get(id)?.version;
      if (before.get(id)?.version === version) continue;
      for (const listener of this.changeListeners) {
        listener({
          id,
          level: folder.level,
          version,
          projectRoot: folder.projectRoot,
        });
      }
    }
  }

  private files(folder: Folder<T>): string[] {
    if (!isPlainPath(folder)) {
      Logger.warn(
        `Ignoring ${this.kind.name} files behind a symlink or out of reach: ${folder.dir}`
      );
      return [];
    }
    try {
      return fs
        .readdirSync(folder.dir)
        .filter(name => this.kind.isFile(name))
        .sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      // One project's folder out of reach must not stop the office
      if (folder.level !== 'project') throw error;
      Logger.warn(`Could not read ${folder.dir}`, {
        error: errorMessage(error),
      });
      return [];
    }
  }
}

/**
 * Whether a project's folder really is in the project: a symlink could
 * make the office read files from somewhere else.
 */
function isPlainPath(folder: {
  dir: string;
  projectRoot?: string | undefined;
}): boolean {
  if (folder.projectRoot === undefined) return true;
  try {
    return [path.dirname(folder.dir), folder.dir].every(
      dir =>
        !(
          fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink() ??
          false
        )
    );
  } catch {
    // No access, or a drive that dropped out: it can't be told to be plain
    return false;
  }
}

function readLayered(
  file: string,
  level: LayerLevel,
  kind: { name: string; maxBytes: number }
): string {
  const stat = level === 'project' ? fs.lstatSync(file) : fs.statSync(file);
  if (!stat.isFile()) throw new Error('Not a regular file');
  if (level === 'project' && stat.nlink > 1) {
    throw new Error(`Refusing a hard-linked ${kind.name}`);
  }
  if (stat.size > kind.maxBytes) {
    throw new Error(`${capitalized(kind.name)} is too large`);
  }
  return fs.readFileSync(file, 'utf8');
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Position templates from three folders: the package's, the user's
 * (`~/.ai-office/positions/`) and a project's
 * (`<project>/.ai-office/positions/`), each overriding the one before by id.
 * Watched folders are reloaded as files change; a file that stops being valid
 * keeps its previous version.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../core/logger';
import { ConflictError, NotFoundError, ValidationError } from '../core/errors';
import { newId } from '../core/ids';
import {
  PositionCatalog,
  PositionConfig,
  Template,
  TemplateLevel,
  templateVersion,
} from './positions';
import { parseTemplate } from './template-validation';
import { watchFolder } from './watch';

export interface TemplateFolders {
  builtin: string;
  user: string;
}

export interface TemplateChange {
  id: string;
  level: TemplateLevel;
  /** Unset when the template was removed. */
  version?: string | undefined;
  projectRoot?: string | undefined;
}

export interface InvalidTemplate {
  file: string;
  level: TemplateLevel;
  error: string;
  /** Of the file's content, so each broken edit is reported once. */
  hash: string;
  projectRoot?: string | undefined;
}

const MAX_TEMPLATE_BYTES = 256 * 1024;

export function isTemplateFile(name: string): boolean {
  return (
    (name.endsWith('.yaml') || name.endsWith('.yml')) &&
    !name.startsWith('.') &&
    // The CEO is not a position that can be hired
    name !== 'ceo.yaml'
  );
}

export function projectTemplatesDir(projectRoot: string): string {
  return path.join(projectRoot, '.ai-office', 'positions');
}

/** One folder's templates, by file name. */
class Folder {
  readonly templates = new Map<string, Template>();
  readonly invalid = new Map<string, InvalidTemplate>();
  watcher: { close(): Promise<void> } | undefined;

  constructor(
    readonly dir: string,
    readonly level: TemplateLevel,
    readonly projectRoot?: string
  ) {}

  /** The folder's template per id; a later file name wins. */
  byId(): Map<string, Template> {
    const result = new Map<string, Template>();
    for (const file of Array.from(this.templates.keys()).sort()) {
      const template = this.templates.get(file)!;
      result.set(template.config.id, template);
    }
    return result;
  }
}

export class TemplateRegistry implements PositionCatalog {
  private readonly shared: Folder[];
  private readonly projects = new Map<string, Folder>();
  private readonly changeListeners = new Set<(c: TemplateChange) => void>();
  private readonly invalidListeners = new Set<(i: InvalidTemplate) => void>();
  private watching = false;

  constructor(folders: TemplateFolders) {
    this.shared = [
      new Folder(folders.builtin, 'builtin'),
      new Folder(folders.user, 'user'),
    ];
    for (const folder of this.shared) this.load(folder);
  }

  /** The folder user templates are saved in. */
  get userDir(): string {
    return this.shared[1]!.dir;
  }

  get(id: string, projectRoot?: string): PositionConfig | undefined {
    return this.find(id, projectRoot)?.config;
  }

  require(id: string, projectRoot?: string): PositionConfig {
    const position = this.get(id, projectRoot);
    if (position === undefined) throw new NotFoundError('Position', id);
    return position;
  }

  list(projectRoot?: string): PositionConfig[] {
    return this.templates(projectRoot).map(t => t.config);
  }

  find(id: string, projectRoot?: string): Template | undefined {
    return this.merged(projectRoot).get(id);
  }

  /** The effective templates, by id. */
  templates(projectRoot?: string): Template[] {
    return Array.from(this.merged(projectRoot).values()).sort((a, b) =>
      a.config.id.localeCompare(b.config.id)
    );
  }

  /** Files that are invalid now. */
  invalidTemplates(projectRoot?: string): InvalidTemplate[] {
    return this.folders(projectRoot).flatMap(f =>
      Array.from(f.invalid.values())
    );
  }

  onChange(listener: (change: TemplateChange) => void): void {
    this.changeListeners.add(listener);
  }

  /** Told of invalid files; also of the ones found so far. */
  onInvalid(listener: (invalid: InvalidTemplate) => void): void {
    this.invalidListeners.add(listener);
    const all = [...this.shared, ...this.projects.values()];
    for (const folder of all) {
      for (const invalid of folder.invalid.values()) listener(invalid);
    }
  }

  /** Reload templates as their files change. */
  watch(): void {
    if (this.watching) return;
    this.watching = true;
    for (const folder of [...this.shared, ...this.projects.values()]) {
      this.watchOne(folder);
    }
  }

  /**
   * Validate a template and write it to the user's folder, or a project's.
   * An existing template with the id is only replaced with `overwrite`.
   */
  save(
    source: string,
    options: { projectRoot?: string; overwrite?: boolean } = {}
  ): Template {
    let parsed: ReturnType<typeof parseTemplate>;
    try {
      parsed = parseTemplate(source);
    } catch (error) {
      throw new ValidationError(
        'template',
        error instanceof Error ? error.message : String(error)
      );
    }
    const id = parsed.config.id;
    if (id === 'ceo') {
      throw new ValidationError('id', '"ceo" is reserved');
    }
    const folder =
      options.projectRoot === undefined
        ? this.shared[1]!
        : this.project(options.projectRoot);
    if (!isPlainPath(folder)) {
      throw new ValidationError('template', `${folder.dir} is a symlink`);
    }
    this.load(folder);
    const existing = folder.byId().get(id);
    const file = existing?.file ?? path.join(folder.dir, `${id}.yaml`);
    const taken = existing !== undefined || fs.existsSync(file);
    if (taken && options.overwrite !== true) {
      throw new ConflictError(`A template already exists at ${file}`);
    }
    fs.mkdirSync(folder.dir, { recursive: true });
    // Renamed into place: never read half written, and never through a link
    const temp = `${file}.${newId()}.tmp`;
    fs.writeFileSync(temp, source, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(temp, file);
    if (this.watching) this.watchOne(folder);
    this.load(folder);
    return folder.byId().get(id)!;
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

  private merged(projectRoot?: string): Map<string, Template> {
    const result = new Map<string, Template>();
    for (const folder of this.folders(projectRoot)) {
      for (const [id, template] of folder.byId()) result.set(id, template);
    }
    return result;
  }

  private folders(projectRoot?: string): Folder[] {
    return projectRoot === undefined || projectRoot === ''
      ? this.shared
      : [...this.shared, this.project(projectRoot)];
  }

  /** A project's folder, loaded when first asked for. */
  private project(projectRoot: string): Folder {
    const key = path.resolve(projectRoot);
    let folder = this.projects.get(key);
    if (folder === undefined) {
      folder = new Folder(projectTemplatesDir(key), 'project', key);
      this.projects.set(key, folder);
      this.load(folder);
      if (this.watching) this.watchOne(folder);
    }
    return folder;
  }

  private watchOne(folder: Folder): void {
    if (folder.watcher !== undefined) return;
    // The package's own folder always exists; the others are made so they
    // can be watched, but never inside a project that is gone
    if (!fs.existsSync(folder.dir)) {
      const parent = folder.projectRoot ?? path.dirname(folder.dir);
      if (folder.level === 'builtin' || !fs.existsSync(parent)) return;
      if (!isPlainPath(folder)) return;
      fs.mkdirSync(folder.dir, { recursive: true });
    }
    folder.watcher = watchFolder(folder.dir, isTemplateFile, () =>
      this.load(folder)
    );
  }

  /** Read a folder, swapping in what changed and is valid. */
  private load(folder: Folder): void {
    const files = templateFiles(folder);
    const before = folder.byId();
    for (const file of Array.from(folder.templates.keys())) {
      if (!files.includes(file)) folder.templates.delete(file);
    }
    for (const file of Array.from(folder.invalid.keys())) {
      if (!files.includes(file)) folder.invalid.delete(file);
    }
    for (const file of files) this.loadFile(folder, file);
    this.announce(folder, before);
  }

  private loadFile(folder: Folder, file: string): void {
    const full = path.join(folder.dir, file);
    let source = '';
    try {
      source = readTemplate(full, folder.level);
      const { config, warnings } = parseTemplate(source);
      const version = templateVersion(config);
      folder.invalid.delete(file);
      if (folder.templates.get(file)?.version === version) return;
      for (const warning of warnings) {
        Logger.warn(`Template ${full}: ${warning}`);
      }
      folder.templates.set(file, {
        config,
        version,
        level: folder.level,
        file: full,
        warnings,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const hash = createHash('sha256')
        .update(source || message)
        .digest('hex')
        .slice(0, 16);
      if (folder.invalid.get(file)?.hash === hash) return;
      const invalid: InvalidTemplate = {
        file: full,
        level: folder.level,
        error: message,
        hash,
        projectRoot: folder.projectRoot,
      };
      folder.invalid.set(file, invalid);
      Logger.warn(`Skipping invalid position template ${full}`, {
        error: message,
        keeps: folder.templates.has(file) ? 'the previous version' : undefined,
      });
      for (const listener of this.invalidListeners) listener(invalid);
    }
  }

  private announce(folder: Folder, before: Map<string, Template>): void {
    const after = folder.byId();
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
}

/**
 * Whether a project's template folder really is in the project: a symlink
 * could make the office read files from somewhere else.
 */
function isPlainPath(folder: Folder): boolean {
  if (folder.projectRoot === undefined) return true;
  return [path.dirname(folder.dir), folder.dir].every(
    dir =>
      !(fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink() ?? false)
  );
}

function templateFiles(folder: Folder): string[] {
  if (!isPlainPath(folder)) {
    Logger.warn(`Ignoring templates behind a symlink: ${folder.dir}`);
    return [];
  }
  try {
    return fs.readdirSync(folder.dir).filter(isTemplateFile).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function readTemplate(file: string, level: TemplateLevel): string {
  const stat = level === 'project' ? fs.lstatSync(file) : fs.statSync(file);
  if (!stat.isFile()) throw new Error('Not a regular file');
  if (level === 'project' && stat.nlink > 1) {
    throw new Error('Refusing a hard-linked template');
  }
  if (stat.size > MAX_TEMPLATE_BYTES) throw new Error('Template is too large');
  return fs.readFileSync(file, 'utf8');
}

import * as chokidar from 'chokidar';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import type { Embedder } from './embedding-service';
import type { DocRepository, StoredChunk } from '../store/repositories/docs';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { readFileGuarded } from '@svanschooten/ai-office-core/fs-guard';
import { chunkMarkdown } from './doc-chunker';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** Where the engine keeps file hashes and sections. */
export type DocIndex = Pick<
  DocRepository,
  'getHash' | 'listPaths' | 'chunkHashes' | 'put' | 'remove'
>;

/** Folders of other people's or generated files. */
const IGNORED_FOLDERS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  'vendor',
  'target',
]);
const OFFICE_FOLDER = '.ai-office';
const MAX_DEPTH = 8;
const MAX_FILES = 2000;
const MAX_FILE_BYTES = 1024 * 1024;
const DEBOUNCE_MS = 500;

export interface SyncEngineOptions {
  /** The embedding model, when not the embedder's default. */
  model?: string | undefined;
  debounceMs?: number | undefined;
  /** The most files indexed. */
  maxFiles?: number | undefined;
}

/**
 * Whether a path in the project is left out: dotfiles and dot folders (by
 * their own name, except `.ai-office`) and dependency or build folders.
 */
export function isIgnored(relative: string): boolean {
  const names = relative.split(path.sep);
  return names.some(
    (name, at) =>
      (name.startsWith('.') && name !== OFFICE_FOLDER) ||
      IGNORED_FOLDERS.has(name) ||
      // What the user attached is no document of the project
      (name === 'attachments' && names[at - 1] === OFFICE_FOLDER)
  );
}

const isMarkdown = (file: string) => file.toLowerCase().endsWith('.md');

/**
 * Keeps the markdown files of a project, `.ai-office/` and its documents,
 * indexed by section in office.db, scoped by the project's root directory.
 */
export class SyncEngine {
  private watcher: chokidar.FSWatcher | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private pendingFiles: Set<string> = new Set();
  /** The files in the index, up to `maxFiles`. */
  private readonly known = new Set<string>();
  private warnedFull = false;
  /** Serializes index mutations, so a file is never indexed twice at once. */
  private work: Promise<void> = Promise.resolve();
  private stopped = false;
  /** Releases a `start` that waits for a watcher closed meanwhile. */
  private abandonWatch: () => void = () => undefined;

  constructor(
    private projectRoot: string,
    private index: DocIndex,
    private embeddingService: Embedder,
    private options: SyncEngineOptions = {}
  ) {}

  /** Watch the project and index what changed since last time. */
  async start() {
    if (this.stopped) return;
    fs.mkdirSync(path.join(this.projectRoot, OFFICE_FOLDER), {
      recursive: true,
    });
    // Watch first, so changes during the initial scan are not missed
    const ready = this.watch();
    const boot = this.work.then(() => this.coldBoot());
    // stop() waits for the initial scan before it closes the stores
    this.work = boot.catch(() => undefined);
    await Promise.all([ready, boot]);
    if (!this.stopped) {
      Logger.info(`SyncEngine started for project at ${this.projectRoot}`);
    }
  }

  async stop() {
    this.stopped = true;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.watcher) {
      const watcher = this.watcher;
      this.watcher = null;
      await watcher.close();
      this.abandonWatch();
    }
    this.pendingFiles.clear();
    await this.work;
  }

  private watch(): Promise<void> {
    const watcher = chokidar.watch(this.projectRoot, {
      ignoreInitial: true,
      followSymlinks: false,
      depth: MAX_DEPTH,
      ignored: (file, stats) => {
        const relative = path.relative(this.projectRoot, file);
        if (relative === '') return false;
        if (isIgnored(relative)) return true;
        return stats?.isFile() === true && !isMarkdown(file);
      },
    });
    this.watcher = watcher;
    const changed = (file: string) => {
      if (isMarkdown(file)) this.onFileChange(file);
    };
    watcher
      .on('add', changed)
      .on('change', changed)
      .on('unlink', file => {
        if (isMarkdown(file)) void this.onFileDelete(file);
      })
      .on('error', error => {
        Logger.warn(`SyncEngine: watching ${this.projectRoot} failed`, {
          error: errorMessage(error),
        });
      });
    return new Promise(resolve => {
      this.abandonWatch = resolve;
      watcher.once('ready', () => resolve());
    });
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.work.then(task).catch(err => {
      Logger.error(`SyncEngine: task failed: ${err}`);
    });
    this.work = next;
    return next;
  }

  private async coldBoot() {
    Logger.info('SyncEngine: Performing cold boot integrity check...');
    const files = this.scan();
    const currentFiles = new Set(files);
    for (const file of files) this.known.add(file);

    // Check for new or changed files
    for (const file of files) {
      if (this.stopped) return;
      await this.tryIndex(file);
    }

    // Cleanup missing files. Call deleteFromIndex directly: the cold boot
    // already holds the work queue, so enqueueing here would deadlock.
    const storedFiles = await this.index.listPaths(this.projectRoot);
    for (const storedFile of storedFiles) {
      if (this.stopped) return;
      if (!currentFiles.has(storedFile)) {
        await this.deleteFromIndex(storedFile);
      }
    }
    Logger.info('SyncEngine: Cold boot complete.');
  }

  /** The project's markdown files, `.ai-office/` first. */
  private scan(): string[] {
    const found: string[] = [];
    const walk = (dir: string, depth: number) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        Logger.debug(`SyncEngine: Skipping ${dir}\n:${err}`);
        return;
      }
      entries.sort(
        (a, b) =>
          Number(b.name === OFFICE_FOLDER) - Number(a.name === OFFICE_FOLDER) ||
          a.name.localeCompare(b.name)
      );
      for (const entry of entries) {
        if (found.length >= this.maxFiles) return;
        const full = path.join(dir, entry.name);
        if (isIgnored(entry.name)) continue;
        // Symbolic links are neither files nor folders here
        if (entry.isDirectory() && depth < MAX_DEPTH) walk(full, depth + 1);
        else if (entry.isFile() && isMarkdown(entry.name)) found.push(full);
      }
    };
    walk(this.projectRoot, 0);
    if (found.length >= this.maxFiles) this.warnFull();
    return found;
  }

  /** One file that can't be indexed doesn't stop the others. */
  private async tryIndex(file: string) {
    try {
      await this.indexFileIfNeeded(file);
    } catch (error) {
      Logger.warn(`SyncEngine: could not index ${file}`, {
        error: errorMessage(error),
      });
    }
  }

  private async indexFileIfNeeded(filePath: string) {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return;
    // Refuses links that reach outside the project
    const content = readFileGuarded(this.projectRoot, filePath, undefined);
    const hash = this.hash(content);
    const storedHash = await this.index.getHash(this.projectRoot, filePath);
    if (hash === storedHash) return;

    Logger.debug(`SyncEngine: Indexing ${filePath}`);
    const known = await this.index.chunkHashes(this.projectRoot, filePath);
    const chunks: StoredChunk[] = [];
    for (const chunk of chunkMarkdown(content)) {
      const input =
        chunk.heading === '' ? chunk.text : `${chunk.heading}\n${chunk.text}`;
      const chunkHash = this.hash(input);
      chunks.push({
        ...chunk,
        hash: chunkHash,
        // Only sections that changed are embedded again
        embedding: known.has(chunkHash)
          ? undefined
          : await this.embeddingService.embed(input, this.options.model),
      });
    }
    await this.index.put(this.projectRoot, filePath, hash, chunks);
  }

  /** Another model gives other vectors, so it is part of the hash. */
  private hash(content: string): string {
    return createHash('sha256')
      .update(`${this.embeddingService.model ?? ''}\0`)
      .update(`${this.options.model ?? ''}\0`)
      .update(content)
      .digest('hex');
  }

  private get maxFiles(): number {
    return this.options.maxFiles ?? MAX_FILES;
  }

  private warnFull(): void {
    if (this.warnedFull) return;
    this.warnedFull = true;
    Logger.warn(
      `SyncEngine: only the first ${this.maxFiles} markdown files of ${this.projectRoot} are indexed`
    );
  }

  private onFileChange(filePath: string) {
    // New files count against the same cap as the first scan
    if (!this.known.has(filePath)) {
      if (this.known.size >= this.maxFiles) {
        this.warnFull();
        return;
      }
      this.known.add(filePath);
    }
    this.pendingFiles.add(filePath);
    this.triggerDebounce();
  }

  private onFileDelete(filePath: string): Promise<void> {
    this.known.delete(filePath);
    return this.enqueue(() => this.deleteFromIndex(filePath));
  }

  private async deleteFromIndex(filePath: string) {
    Logger.debug(`SyncEngine: Deleting ${filePath} from index`);
    await this.index.remove(this.projectRoot, filePath);
  }

  private triggerDebounce() {
    // Not reset by further changes: a file written all the time is still
    // indexed
    if (this.debounceTimer) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.enqueue(() => this.processPending());
    }, this.options.debounceMs ?? DEBOUNCE_MS);
  }

  private async processPending() {
    if (this.stopped) return;
    const files = Array.from(this.pendingFiles);
    this.pendingFiles.clear();

    for (const file of files) {
      if (!this.stopped && fs.existsSync(file)) await this.tryIndex(file);
    }
  }
}

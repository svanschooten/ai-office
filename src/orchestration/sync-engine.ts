import * as chokidar from 'chokidar';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { EmbeddingService } from '../shared/embedding-service';
import { VectorStore } from '../shared/vector-store';
import { ProjectDatabase } from '../data/database/project';
import { Logger } from '../shared/logger';

export class SyncEngine {
  private watcher: chokidar.FSWatcher | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private pendingFiles: Set<string> = new Set();
  /** Serializes index mutations so LanceDB never sees concurrent writes. */
  private work: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    private projectRoot: string,
    private db: ProjectDatabase,
    private vectorStore: VectorStore,
    private embeddingService: EmbeddingService,
    private modelOverride?: string
  ) {}

  async start() {
    const boot = (async () => {
      await this.db.initializeSchema();
      await this.coldBoot();
    })();
    // stop() waits for the initial scan before it closes the stores
    this.work = boot.catch(() => undefined);
    await boot;
    if (this.stopped) return;

    const aiOfficePath = path.join(this.projectRoot, '.ai-office');

    this.watcher = chokidar.watch(`${aiOfficePath}/**/*.md`, {
      ignored: /(^|[/\\])\../, // ignore dotfiles
      persistent: true,
    });

    this.watcher
      .on('add', filePath => this.onFileChange(filePath))
      .on('change', filePath => this.onFileChange(filePath))
      .on('unlink', filePath => {
        void this.onFileDelete(filePath);
      });

    Logger.info(`SyncEngine started for project at ${this.projectRoot}`);
  }

  async stop() {
    this.stopped = true;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
    this.pendingFiles.clear();
    await this.work;
    await this.vectorStore.close();
    await this.db.close();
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
    const aiOfficePath = path.join(this.projectRoot, '.ai-office');
    if (!fs.existsSync(aiOfficePath)) {
      fs.mkdirSync(aiOfficePath, { recursive: true });
    }

    const files = this.scanDir(aiOfficePath).filter(f => f.endsWith('.md'));
    const currentFiles = new Set(files);

    // Check for new or changed files
    for (const file of files) {
      if (this.stopped) return;
      await this.indexFileIfNeeded(file);
    }

    // Cleanup missing files. Call deleteFromIndex directly: the cold boot
    // already holds the work queue, so enqueueing here would deadlock.
    const storedFiles = await this.db.getAllStoredFiles();
    for (const storedFile of storedFiles) {
      if (this.stopped) return;
      if (!currentFiles.has(storedFile)) {
        await this.deleteFromIndex(storedFile);
      }
    }
    Logger.info('SyncEngine: Cold boot complete.');
  }

  private scanDir(dir: string): string[] {
    let results: string[] = [];
    if (!fs.existsSync(dir)) return results;

    const list = fs.readdirSync(dir);
    list.forEach(file => {
      const name = file;
      const fullPath = path.join(dir, file);

      // Skip hidden files/dirs and lancedb internal directory
      if (name.startsWith('.') || name === 'lancedb') {
        return;
      }

      try {
        const stat = fs.statSync(fullPath);
        if (stat && stat.isDirectory()) {
          results = results.concat(this.scanDir(fullPath));
        } else {
          results.push(fullPath);
        }
      } catch (err) {
        // File might have been deleted between readdir and stat (common for temp files)
        Logger.debug(
          `SyncEngine: Skipping file that could not be accessed: ${fullPath}\n:${err}`
        );
      }
    });
    return results;
  }

  private async indexFileIfNeeded(filePath: string) {
    const content = fs.readFileSync(filePath, 'utf-8');
    const hash = createHash('sha256').update(content).digest('hex');
    const storedHash = await this.db.getStoredHash(filePath);

    if (hash !== storedHash) {
      Logger.debug(`SyncEngine: Indexing ${filePath}`);
      const vector = await this.embeddingService.embed(
        content,
        this.modelOverride
      );
      await this.vectorStore.upsert({
        id: filePath,
        text: content,
        vector,
        metadata: {
          path: filePath,
          updatedAt: new Date().toISOString(),
        },
      });
      await this.db.updateHash(filePath, hash);
    }
  }

  private onFileChange(filePath: string) {
    this.pendingFiles.add(filePath);
    this.triggerDebounce();
  }

  private onFileDelete(filePath: string): Promise<void> {
    return this.enqueue(() => this.deleteFromIndex(filePath));
  }

  private async deleteFromIndex(filePath: string) {
    Logger.debug(`SyncEngine: Deleting ${filePath} from index`);
    await this.vectorStore.delete(filePath);
    await this.db.removeHash(filePath);
  }

  private triggerDebounce() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      void this.enqueue(() => this.processPending());
    }, 500);
  }

  private async processPending() {
    if (this.stopped) return;
    const files = Array.from(this.pendingFiles);
    this.pendingFiles.clear();

    for (const file of files) {
      if (!this.stopped && fs.existsSync(file)) {
        await this.indexFileIfNeeded(file);
      }
    }
  }
}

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

  constructor(
    private projectRoot: string,
    private db: ProjectDatabase,
    private vectorStore: VectorStore,
    private embeddingService: EmbeddingService,
    private modelOverride?: string
  ) {}

  async start() {
    await this.db.initializeSchema();
    await this.coldBoot();

    const aiOfficePath = path.join(this.projectRoot, '.ai-office');

    this.watcher = chokidar.watch(`${aiOfficePath}/**/*.md`, {
      ignored: /(^|[/\\])\../, // ignore dotfiles
      persistent: true,
    });

    this.watcher
      .on('add', filePath => this.onFileChange(filePath))
      .on('change', filePath => this.onFileChange(filePath))
      .on('unlink', filePath => this.onFileDelete(filePath));

    Logger.info(`SyncEngine started for project at ${this.projectRoot}`);
  }

  async stop() {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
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
      await this.indexFileIfNeeded(file);
    }

    // Cleanup missing files
    const storedFiles = await this.db.getAllStoredFiles();
    for (const storedFile of storedFiles) {
      if (!currentFiles.has(storedFile)) {
        await this.onFileDelete(storedFile);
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

  private async onFileDelete(filePath: string) {
    Logger.debug(`SyncEngine: Deleting ${filePath} from index`);
    await this.vectorStore.delete(filePath);
    await this.db.removeHash(filePath);
  }

  private triggerDebounce() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => this.processPending(), 500);
  }

  private async processPending() {
    const files = Array.from(this.pendingFiles);
    this.pendingFiles.clear();

    for (const file of files) {
      if (fs.existsSync(file)) {
        await this.indexFileIfNeeded(file);
      }
    }
  }
}

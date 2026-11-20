import * as fs from 'fs';
import * as path from 'path';
import { CEOWorker } from '../orchestration/ceo/agent';
import { Logger } from '../shared/logger';
import { loadGlobalConfig } from '../data/config/loader';
import { ServerConfigSchema } from '../data/config/schemas';
import { Office } from '../orchestration/office';
import { MessageBus, DefaultMessageBus } from '../shared/message-bus';
import {
  getAIOfficeHome,
  resolvePath,
  getConfigDir,
  getPositionsDir,
  getLogsDir,
} from '../shared/paths';
import { HttpServer } from './http-server';
import type { DaemonInterface } from './types';
import {
  Project,
  ProjectId,
  AgentMessageType,
  MessagePriority,
} from '../shared/types';

export class Daemon implements DaemonInterface {
  private office: Office;
  private ceoWorker: CEOWorker;
  private messageBus: MessageBus;
  private port: number;
  private pidFile: string;
  private projectRoot: string;
  private apiServer: HttpServer | null = null;
  private serverConfig: { host: string; allowed_hosts: string[] };
  private workspaceRoots: string[] | undefined;

  constructor() {
    this.projectRoot = path.join(__dirname, '..', '..');

    // Initialize user home directory with default configs and positions
    this.initializeUserHome();

    this.port =
      process.env.AI_OFFICE_PORT !== undefined &&
      process.env.AI_OFFICE_PORT !== ''
        ? parseInt(process.env.AI_OFFICE_PORT)
        : 5300;
    this.pidFile = path.join(getAIOfficeHome(), 'daemon.pid');

    const configDir = getConfigDir(this.projectRoot);
    const configPath = path.join(configDir, 'config.yaml');
    const globalConfig = loadGlobalConfig(configPath);

    // Parsed configs always have `server`; only partial test configs don't.
    this.serverConfig = globalConfig.server ?? ServerConfigSchema.parse({});
    this.workspaceRoots = globalConfig.workspace_roots?.map(p => resolvePath(p));

    // Configure logger with settings from global config
    if (globalConfig.logging) {
      Logger.configure(globalConfig.logging);
    }

    this.messageBus = new DefaultMessageBus();
    this.office = new Office(this.projectRoot);
    this.office.setMessageBus(this.messageBus);
    this.ceoWorker = CEOWorker.getInstance(
      this.office,
      undefined,
      globalConfig,
      getPositionsDir(this.projectRoot),
      this.messageBus
    );
    this.office.setCEO(this.ceoWorker);

    /**
     * Register user address on the message bus
     */
    this.messageBus.register('user', async message => {
      await this.office.getDatabase().addToInbox({
        ...message,
        status: 'pending',
        receivedAt: new Date().toISOString(),
      });
      Logger.info(`Daemon: Message delivered to user inbox`, {
        from: message.from,
        subject: message.subject,
      });
    });
  }

  /**
   * Start the daemon
   */
  public async start() {
    this.checkPID();
    this.ensureDirectories();

    // Write PID file
    fs.writeFileSync(this.pidFile, process.pid.toString());

    // Start CEO Worker
    try {
      await this.ceoWorker.start();
      Logger.info('Daemon: CEO worker started');
    } catch (error) {
      Logger.error('Daemon: Failed to start CEO worker', {
        error: error instanceof Error ? error.message : String(error),
      });
      this.cleanup();
      process.exit(1);
    }

    // Start API Server
    this.apiServer = new HttpServer(
      this,
      this.office,
      this.ceoWorker,
      {
        port: this.port,
        host: this.serverConfig.host,
        allowedHosts: this.serverConfig.allowed_hosts,
        workspaceRoots: this.workspaceRoots,
      }
    );
    this.apiServer.listen();

    // Handle termination
    process.on('SIGTERM', () => {
      Logger.info('Daemon: Received SIGTERM');
      void this.stop();
    });
    process.on('SIGINT', () => {
      Logger.info('Daemon: Received SIGINT');
      void this.stop();
    });
  }

  /**
   * Stop the daemon
   */
  public async stop(): Promise<void> {
    Logger.info('Daemon: Stopping...');
    // Callers (signal handlers, POST /office/stop) fire and forget this, so it
    // must never reject: always remove the PID file and exit.
    let exitCode = 0;
    try {
      if (this.apiServer) {
        this.apiServer.close();
      }
      if (this.ceoWorker.getStatus().isActive) {
        await this.ceoWorker.stop();
      }
      Logger.info('Daemon: Stopped');
    } catch (error) {
      exitCode = 1;
      Logger.error('Daemon: Failed to stop cleanly', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    this.cleanup();
    process.exit(exitCode);
  }

  /**
   * Submit a project to the office
   */
  public async submitProject(params: {
    description: string;
    name?: string;
    rootDirectory: string;
  }): Promise<{ projectId: ProjectId; projectUrl: string }> {
    const { description, name, rootDirectory } = params;

    if (!this.ceoWorker.getStatus().isActive) {
      throw new Error('CEO agent is not running');
    }

    const projectId = `project-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;

    const project: Project = {
      id: projectId,
      name,
      description,
      rootDirectory,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Add project to office and CEO
    await this.ceoWorker.addProject(project);

    // Create the initial project.md
    const projectUrl = await this.createInitialProjectDocument(project);

    // Queue analysis in CEO
    await this.ceoWorker.enqueueMessage({
      id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      type: AgentMessageType.ANALYZE_PROJECT,
      sender: 'SYSTEM',
      payload: { projectId },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });

    return {
      projectId,
      projectUrl,
    };
  }

  /**
   * Create an initial project.md document while analysis is pending
   */
  private async createInitialProjectDocument(
    project: Project
  ): Promise<string> {
    const aiOfficeDir = path.join(project.rootDirectory, '.ai-office');
    if (!fs.existsSync(aiOfficeDir)) {
      fs.mkdirSync(aiOfficeDir, { recursive: true });
    }

    const projectMdPath = path.join(aiOfficeDir, 'project.md');

    let content = `# Project: ${project.name ?? 'Analyzing...'}\n`;
    content += `ID: ${project.id}\n`;
    content += `Status: ${project.status}\n\n`;

    content += `## Description\n${project.description}\n\n`;
    content += `*Analysis in progress...*\n`;

    fs.writeFileSync(projectMdPath, content);

    return path.relative(process.cwd(), projectMdPath);
  }

  private checkPID() {
    if (fs.existsSync(this.pidFile)) {
      const content = fs.readFileSync(this.pidFile, 'utf8').trim();
      if (!content) return;

      const pid = parseInt(content);
      if (isNaN(pid)) return;

      let running: boolean;
      try {
        // Check if process is still running
        process.kill(pid, 0);
        running = true;
      } catch {
        running = false;
      }

      if (running) {
        Logger.error(
          `Daemon: Another instance is already running (PID: ${pid}).`
        );
        process.exit(1);
      } else {
        // Process is not running, safe to overwrite
        Logger.warn(
          `Daemon: Found stale PID file for PID ${pid}. Overwriting.`
        );
      }
    }
  }

  private ensureDirectories() {
    const aiOfficeDir = getAIOfficeHome();
    if (!fs.existsSync(aiOfficeDir)) {
      fs.mkdirSync(aiOfficeDir, { recursive: true });
    }

    const logsDir = getLogsDir();
    if (!fs.existsSync(logsDir)) {
      fs.mkdirSync(logsDir, { recursive: true });
    }

    const configDir = getConfigDir(this.projectRoot);
    const configPath = path.join(configDir, 'config.yaml');
    const globalConfig = loadGlobalConfig(configPath);
    const dataDir = resolvePath(globalConfig.data_directory);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  }

  /**
   * Initialize the user's home directory (~/.ai-office) with default
   * configuration and positions if they don't already exist.
   */
  private initializeUserHome() {
    const aiOfficeHome = getAIOfficeHome();
    const userConfigDir = path.join(aiOfficeHome, 'config');
    const userPositionsDir = path.join(aiOfficeHome, 'positions');
    const userLogsDir = getLogsDir();

    // Ensure base directories exist
    if (!fs.existsSync(aiOfficeHome)) {
      fs.mkdirSync(aiOfficeHome, { recursive: true });
    }

    if (!fs.existsSync(userLogsDir)) {
      fs.mkdirSync(userLogsDir, { recursive: true });
    }

    // Copy default config if it doesn't exist
    if (!fs.existsSync(userConfigDir)) {
      const defaultConfigDir = path.join(this.projectRoot, 'config');
      if (fs.existsSync(defaultConfigDir)) {
        Logger.info(`Initializing default configuration in ${userConfigDir}`);
        this.copyRecursiveSync(defaultConfigDir, userConfigDir);
      }
    }

    // Copy default positions if they don't exist
    if (!fs.existsSync(userPositionsDir)) {
      const defaultPositionsDir = path.join(this.projectRoot, 'positions');
      if (fs.existsSync(defaultPositionsDir)) {
        Logger.info(`Initializing default positions in ${userPositionsDir}`);
        this.copyRecursiveSync(defaultPositionsDir, userPositionsDir);
      }
    }
  }

  /**
   * Recursively copy a directory
   */
  private copyRecursiveSync(src: string, dest: string) {
    if (!fs.existsSync(src)) return;

    fs.mkdirSync(dest, { recursive: true });
    const entries = fs.readdirSync(src, { withFileTypes: true });

    for (const entry of entries) {
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);

      if (entry.isDirectory()) {
        this.copyRecursiveSync(srcPath, destPath);
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }

  private cleanup() {
    if (fs.existsSync(this.pidFile)) {
      fs.unlinkSync(this.pidFile);
    }
  }
}

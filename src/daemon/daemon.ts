import * as fs from 'fs';
import * as path from 'path';
import { CEOWorker } from '../orchestration/ceo/agent';
import { Logger } from '../shared/logger';
import { loadGlobalConfig } from '../data/config/loader';
import { Office } from '../orchestration/office';
import { getAIOfficeHome, resolvePath } from '../shared/paths';
import { HttpServer, DaemonInterface } from './http-server';
import { Project, ProjectId, AgentMessageType, MessagePriority } from '../shared/types';

export class Daemon implements DaemonInterface {
  private office: Office;
  private ceoWorker: CEOWorker;
  private port: number;
  private pidFile: string;
  private projectRoot: string;
  private apiServer: HttpServer | null = null;

  constructor() {
    this.projectRoot = path.join(__dirname, '..', '..');
    this.port =
      process.env.AI_OFFICE_PORT !== undefined &&
      process.env.AI_OFFICE_PORT !== ''
        ? parseInt(process.env.AI_OFFICE_PORT)
        : 5300;
    this.pidFile = path.join(getAIOfficeHome(), 'daemon.pid');

    const configPath = path.join(this.projectRoot, 'config', 'config.yaml');
    const globalConfig = loadGlobalConfig(configPath);

    this.office = new Office(this.projectRoot);
    this.ceoWorker = CEOWorker.getInstance(undefined, globalConfig);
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
      this.port
    );
    this.apiServer.listen();

    // Handle termination
    process.on('SIGTERM', async () => {
      Logger.info('Daemon: Received SIGTERM');
      await this.stop();
    });
    process.on('SIGINT', async () => {
      Logger.info('Daemon: Received SIGINT');
      await this.stop();
    });
  }

  /**
   * Stop the daemon
   */
  public async stop(): Promise<void> {
    Logger.info('Daemon: Stopping...');
    if (this.apiServer) {
      this.apiServer.close();
    }
    if (this.ceoWorker.getStatus().isActive) {
      await this.ceoWorker.stop();
    }
    this.cleanup();
    Logger.info('Daemon: Stopped');
    process.exit(0);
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

    // Add to office state
    this.office.addProject(project);

    // Also add to CEO's projects (for now, until we refactor further)
    this.ceoWorker.addProject(project);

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
  private async createInitialProjectDocument(project: Project): Promise<string> {
    const aiOfficeDir = path.join(project.rootDirectory, '.ai-office');
    if (!fs.existsSync(aiOfficeDir)) {
      fs.mkdirSync(aiOfficeDir, { recursive: true });
    }

    const projectMdPath = path.join(aiOfficeDir, 'project.md');

    let content = `# Project: ${project.name || 'Analyzing...'}\n`;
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
    const aiOfficeDir = path.dirname(this.pidFile);
    if (!fs.existsSync(aiOfficeDir)) {
      fs.mkdirSync(aiOfficeDir, { recursive: true });
    }

    const configPath = path.join(this.projectRoot, 'config', 'config.yaml');
    const globalConfig = loadGlobalConfig(configPath);
    const dataDir = resolvePath(globalConfig.data_directory);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  }

  private cleanup() {
    if (fs.existsSync(this.pidFile)) {
      fs.unlinkSync(this.pidFile);
    }
  }

}

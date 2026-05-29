import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { CEOWorker } from '../orchestration/ceo/agent';
import { Logger } from '../shared/logger';
import { loadGlobalConfig } from '../data/config/loader';
import { Office } from '../orchestration/office';
import { getAIOfficeHome, resolvePath } from '../shared/paths';

export class Daemon {
  private server: http.Server;
  private office: Office;
  private ceoWorker: CEOWorker;
  private port: number;
  private pidFile: string;
  private projectRoot: string;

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

    this.server = http.createServer(this.handleRequest.bind(this));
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

    this.server.listen(this.port, () => {
      Logger.info(`Daemon: Server listening on port ${this.port}`);
    });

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
  public async stop() {
    Logger.info('Daemon: Stopping...');
    if (this.ceoWorker.getStatus().isActive) {
      await this.ceoWorker.stop();
    }
    this.server.close();
    this.cleanup();
    Logger.info('Daemon: Stopped');
    process.exit(0);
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

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ) {
    const { method, url } = req;
    const pathname = url ?? '';

    const sendJSON = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    const getBody = (): Promise<Record<string, unknown>> => {
      return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', chunk => {
          body += chunk.toString();
        });
        req.on('end', () => {
          try {
            resolve(JSON.parse(body || '{}'));
          } catch (e) {
            reject(e);
          }
        });
      });
    };

    try {
      // Status
      if (method === 'GET' && pathname === '/status') {
        const status = this.ceoWorker.getStatus();
        // Enrich status with Office data if needed
        sendJSON(200, status);
      }
      // Queues
      else if (method === 'GET' && pathname === '/ceo/queue') {
        sendJSON(200, this.ceoWorker.getMessageQueue());
      } else if (method === 'GET' && pathname.startsWith('/workers/')) {
        const parts = pathname.split('/');
        const id = parts[2];
        const subAction = parts[3];

        if (!id) {
          sendJSON(400, { error: 'Worker ID required' });
          return;
        }

        const worker = this.ceoWorker.getActiveWorkers().get(id);
        if (!worker) {
          sendJSON(404, { error: 'Worker not found' });
          return;
        }

        if (subAction === 'queue') {
          sendJSON(200, worker.getMessageQueue());
        } else {
          sendJSON(200, worker.getConfig());
        }
      }
      // Stop
      else if (method === 'POST' && pathname === '/stop') {
        Logger.info('Daemon: Received stop request via HTTP');
        sendJSON(200, { message: 'Stopping daemon...' });
        // Give it a small delay to ensure response is sent
        setTimeout(() => this.stop(), 100);
      }
      // Projects
      else if (method === 'POST' && pathname === '/project') {
        const body = await getBody();
        if (typeof body.description !== 'string') {
          sendJSON(400, { error: 'Description must be a string' });
          return;
        }
        const result = await this.ceoWorker.submitProject({
          description: body.description,
          name: body.name as string | undefined,
          rootDirectory: body.rootDirectory as string,
        });
        sendJSON(200, result);
      } else if (method === 'POST' && pathname === '/approve') {
        const body = await getBody();
        if (typeof body.teamId !== 'string') {
          sendJSON(400, { error: 'Team ID must be a string' });
          return;
        }
        await this.ceoWorker.approveTeam(body.teamId);
        sendJSON(200, { success: true });
      } else if (method === 'POST' && pathname === '/reject') {
        const body = await getBody();
        if (typeof body.teamId !== 'string') {
          sendJSON(400, { error: 'Team ID must be a string' });
          return;
        }
        await this.ceoWorker.rejectTeam(body.teamId);
        sendJSON(200, { success: true });
      } else if (method === 'GET' && pathname === '/projects') {
        sendJSON(200, this.ceoWorker.listProjects());
      } else if (method === 'GET' && pathname.startsWith('/projects/')) {
        const parts = pathname.split('/');
        const id = parts[2];
        const subAction = parts[3];

        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Project ID required' });
          return;
        }

        if (subAction === 'team') {
          sendJSON(200, this.ceoWorker.getProjectTeam(id));
        } else {
          sendJSON(200, this.ceoWorker.getProject(id));
        }
      } else if (method === 'PATCH' && pathname.startsWith('/projects/')) {
        const parts = pathname.split('/');
        const id = parts[2];
        const subAction = parts[3];
        const body = await getBody();

        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Project ID required' });
          return;
        }

        if (subAction === 'team') {
          sendJSON(200, this.ceoWorker.updateProjectTeam(id, body));
        } else {
          sendJSON(200, this.ceoWorker.updateProject(id, body));
        }
      } else if (
        method === 'POST' &&
        pathname.startsWith('/projects/') &&
        pathname.endsWith('/pause')
      ) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Project ID required' });
          return;
        }
        sendJSON(200, this.ceoWorker.pauseProject(id));
      } else if (
        method === 'POST' &&
        pathname.startsWith('/projects/') &&
        pathname.endsWith('/resume')
      ) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Project ID required' });
          return;
        }
        await this.ceoWorker.resumeProject(id);
        sendJSON(200, { success: true });
      } else if (
        method === 'POST' &&
        pathname.startsWith('/projects/') &&
        pathname.endsWith('/re-evaluate')
      ) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Project ID required' });
          return;
        }
        await this.ceoWorker.reEvaluateProject(id);
        sendJSON(200, { success: true });
      } else if (
        method === 'POST' &&
        pathname.startsWith('/projects/') &&
        pathname.endsWith('/approve-plan')
      ) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Project ID required' });
          return;
        }
        await this.ceoWorker.approveProjectPlan(id);
        sendJSON(200, { success: true });
      } else if (method === 'DELETE' && pathname.startsWith('/projects/')) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Project ID required' });
          return;
        }
        this.ceoWorker.deleteProject(id);
        sendJSON(200, { success: true });
      }
      // Backends
      else if (method === 'GET' && pathname === '/backends') {
        sendJSON(200, this.office.listBackends());
      } else if (method === 'POST' && pathname === '/backends') {
        const body = await getBody();
        const { id, ...config } = body;
        if (typeof id !== 'string') {
          sendJSON(400, { error: 'Backend ID must be a string' });
          return;
        }
        sendJSON(200, this.office.addBackend(id, config));
      } else if (method === 'GET' && pathname.startsWith('/backends/')) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Backend ID required' });
          return;
        }
        sendJSON(200, this.office.getBackend(id));
      } else if (method === 'PATCH' && pathname.startsWith('/backends/')) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Backend ID required' });
          return;
        }
        const body = await getBody();
        sendJSON(200, this.office.updateBackend(id, body));
      }
      // Inbox
      else if (method === 'GET' && pathname === '/inbox') {
        sendJSON(200, await this.ceoWorker.listInbox());
      } else {
        sendJSON(404, { error: 'Not Found' });
      }
    } catch (error) {
      Logger.error('Daemon: Request error', {
        method,
        pathname,
        error: error instanceof Error ? error.message : String(error),
      });
      sendJSON(500, {
        error: error instanceof Error ? error.message : 'Internal Server Error',
      });
    }
  }
}

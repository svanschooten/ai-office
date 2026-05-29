import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { CEOWorker } from '../orchestration/ceo/agent';
import { Logger } from '../shared/logger';
import { loadGlobalConfig } from '../data/config/loader';
import { Office } from '../orchestration/office';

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
    this.pidFile = path.join(this.projectRoot, '.ai-office', 'daemon.pid');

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
    process.on('SIGTERM', () => this.stop());
    process.on('SIGINT', () => this.stop());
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
    const dataDir = globalConfig.data_directory;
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
      // Stop
      else if (method === 'POST' && pathname === '/stop') {
        sendJSON(200, { message: 'Stopping daemon...' });
        this.stop();
      }
      // Tasks
      else if (method === 'POST' && pathname === '/task') {
        const body = await getBody();
        if (typeof body.description !== 'string') {
          sendJSON(400, { error: 'Description must be a string' });
          return;
        }
        const result = await this.ceoWorker.submitTask({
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
      } else if (method === 'GET' && pathname === '/tasks') {
        // Move this to Office
        sendJSON(200, this.ceoWorker.listTasks());
      } else if (method === 'GET' && pathname.startsWith('/tasks/')) {
        const parts = pathname.split('/');
        const id = parts[2];
        const subAction = parts[3];

        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Task ID required' });
          return;
        }

        if (subAction === 'team') {
          sendJSON(200, this.ceoWorker.getTaskTeam(id));
        } else {
          sendJSON(200, this.ceoWorker.getTask(id));
        }
      } else if (method === 'PATCH' && pathname.startsWith('/tasks/')) {
        const parts = pathname.split('/');
        const id = parts[2];
        const subAction = parts[3];
        const body = await getBody();

        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Task ID required' });
          return;
        }

        if (subAction === 'team') {
          sendJSON(200, this.ceoWorker.updateTaskTeam(id, body));
        } else {
          sendJSON(200, this.ceoWorker.updateTask(id, body));
        }
      } else if (
        method === 'POST' &&
        pathname.startsWith('/tasks/') &&
        pathname.endsWith('/pause')
      ) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Task ID required' });
          return;
        }
        sendJSON(200, this.ceoWorker.pauseTask(id));
      } else if (
        method === 'POST' &&
        pathname.startsWith('/tasks/') &&
        pathname.endsWith('/re-evaluate')
      ) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Task ID required' });
          return;
        }
        await this.ceoWorker.reEvaluateTask(id);
        sendJSON(200, { success: true });
      } else if (
        method === 'POST' &&
        pathname.startsWith('/tasks/') &&
        pathname.endsWith('/approve-plan')
      ) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Task ID required' });
          return;
        }
        await this.ceoWorker.approvePlan(id);
        sendJSON(200, { success: true });
      } else if (method === 'DELETE' && pathname.startsWith('/tasks/')) {
        const id = pathname.split('/')[2];
        if (id === undefined || id === '') {
          sendJSON(400, { error: 'Task ID required' });
          return;
        }
        this.ceoWorker.deleteTask(id);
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
      // Questions
      else if (method === 'GET' && pathname === '/questions') {
        sendJSON(200, await this.ceoWorker.listIncomingQuestions());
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

import * as http from 'http';
import { CEOWorker } from '../orchestration/ceo/agent';
import { Office } from '../orchestration/office';
import { Logger } from '../shared/logger';

export interface DaemonInterface {
  submitProject(params: {
    description: string;
    name?: string | undefined;
    rootDirectory: string;
  }): Promise<{ projectId: string; projectUrl: string }>;
  stop(): Promise<void>;
}

export class HttpServer {
  private server: http.Server;
  private port: number;

  constructor(
    private daemon: DaemonInterface,
    private office: Office,
    private ceoWorker: CEOWorker,
    port?: number
  ) {
    this.port = port || 5300;
    this.server = http.createServer(this.handleRequest.bind(this));
  }

  public listen(): void {
    this.server.listen(this.port, () => {
      Logger.info(`API Server: Listening on port ${this.port}`);
    });
  }

  public close(): void {
    this.server.close();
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
        Logger.info('API Server: Received stop request via HTTP');
        sendJSON(200, { message: 'Stopping daemon...' });
        // Give it a small delay to ensure response is sent
        setTimeout(() => this.daemon.stop(), 100);
      }
      // Projects
      else if (method === 'POST' && pathname === '/project') {
        const body = await getBody();
        if (typeof body.description !== 'string') {
          sendJSON(400, { error: 'Description must be a string' });
          return;
        }
        const result = await this.daemon.submitProject({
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

        if (!id) {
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

        if (!id) {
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
        if (!id) {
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
        if (!id) {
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
        if (!id) {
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
        if (!id) {
          sendJSON(400, { error: 'Project ID required' });
          return;
        }
        await this.ceoWorker.approveProjectPlan(id);
        sendJSON(200, { success: true });
      } else if (method === 'DELETE' && pathname.startsWith('/projects/')) {
        const id = pathname.split('/')[2];
        if (!id) {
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
        if (!id) {
          sendJSON(400, { error: 'Backend ID required' });
          return;
        }
        sendJSON(200, this.office.getBackend(id));
      } else if (method === 'PATCH' && pathname.startsWith('/backends/')) {
        const id = pathname.split('/')[2];
        if (!id) {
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
      Logger.error('API Server: Request error', {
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

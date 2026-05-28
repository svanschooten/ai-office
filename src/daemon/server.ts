import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { CEOAgent } from '../orchestration/ceo/agent';
import { Logger } from '../shared/logger';
import { loadGlobalConfig } from '../data/config/loader';

const PORT = process.env.AI_OFFICE_PORT
  ? parseInt(process.env.AI_OFFICE_PORT)
  : 5300;
const PID_FILE = path.join(process.cwd(), '.ai-office', 'daemon.pid');

/**
 * Daemon server for AI.Office
 * This process keeps the CEOAgent running and provides an HTTP API for the CLI.
 */
async function startServer() {
  const projectRoot = path.join(__dirname, '..', '..');
  const configPath = path.join(projectRoot, 'config', 'config.yaml');
  const globalConfig = loadGlobalConfig(configPath);
  const dataDir = globalConfig.data_directory;

  // Ensure data directory exists
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  // Write PID file
  fs.writeFileSync(PID_FILE, process.pid.toString());

  const ceoAgent = CEOAgent.getInstance();

  // Start the CEO agent
  try {
    await ceoAgent.start();
    Logger.info('Daemon: CEO agent started');
  } catch (error) {
    Logger.error('Daemon: Failed to start CEO agent', {
      error: error instanceof Error ? error.message : String(error),
    });
    process.exit(1);
  }

  const server = http.createServer(async (req, res) => {
    const { method, url } = req;
    const pathname = url || '';

    // Helper to send JSON responses
    const sendJSON = (status: number, data: any) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    // Helper to get request body
    const getBody = (): Promise<any> => {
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
      if (method === 'GET' && pathname === '/status') {
        sendJSON(200, ceoAgent.getStatus());
      } else if (method === 'POST' && pathname === '/task') {
        const body = await getBody();
        const taskId = await ceoAgent.submitTask(body.description);
        sendJSON(200, { taskId });
      } else if (method === 'POST' && pathname === '/approve') {
        const body = await getBody();
        await ceoAgent.approveTeam(body.teamId);
        sendJSON(200, { success: true });
      } else if (method === 'POST' && pathname === '/reject') {
        const body = await getBody();
        await ceoAgent.rejectTeam(body.teamId);
        sendJSON(200, { success: true });
      } else if (method === 'GET' && pathname === '/backends') {
        sendJSON(200, ceoAgent.listBackends());
      } else if (method === 'POST' && pathname === '/backends') {
        const body = await getBody();
        const { id, ...config } = body;
        sendJSON(200, ceoAgent.addBackend(id, config));
      } else if (method === 'GET' && pathname.startsWith('/backends/')) {
        const id = pathname.split('/')[2];
        if (!id) {
          sendJSON(400, { error: 'Backend ID is required' });
        } else {
          sendJSON(200, ceoAgent.getBackend(id));
        }
      } else if (method === 'PATCH' && pathname.startsWith('/backends/')) {
        const id = pathname.split('/')[2];
        if (!id) {
          sendJSON(400, { error: 'Backend ID is required' });
        } else {
          const body = await getBody();
          sendJSON(200, ceoAgent.updateBackend(id, body));
        }
      } else if (method === 'GET' && pathname === '/tasks') {
        sendJSON(200, ceoAgent.listTasks());
      } else if (method === 'GET' && pathname.startsWith('/tasks/')) {
        const parts = pathname.split('/');
        const id = parts[2];
        if (!id) {
          sendJSON(400, { error: 'Task ID is required' });
        } else if (parts.length === 4 && parts[3] === 'team') {
          sendJSON(200, ceoAgent.getTaskTeam(id));
        } else {
          sendJSON(200, ceoAgent.getTask(id));
        }
      } else if (method === 'PATCH' && pathname.startsWith('/tasks/')) {
        const parts = pathname.split('/');
        const id = parts[2];
        if (!id) {
          sendJSON(400, { error: 'Task ID is required' });
        } else {
          const body = await getBody();
          if (parts.length === 4 && parts[3] === 'team') {
            sendJSON(200, ceoAgent.updateTaskTeam(id, body));
          } else {
            sendJSON(200, ceoAgent.updateTask(id, body));
          }
        }
      } else if (
        method === 'POST' &&
        pathname.startsWith('/tasks/') &&
        pathname.endsWith('/pause')
      ) {
        const id = pathname.split('/')[2];
        if (!id) {
          sendJSON(400, { error: 'Task ID is required' });
        } else {
          sendJSON(200, ceoAgent.pauseTask(id));
        }
      } else if (method === 'DELETE' && pathname.startsWith('/tasks/')) {
        const id = pathname.split('/')[2];
        if (!id) {
          sendJSON(400, { error: 'Task ID is required' });
        } else {
          ceoAgent.deleteTask(id);
          sendJSON(200, { success: true });
        }
      } else if (method === 'GET' && pathname === '/questions') {
        sendJSON(200, await ceoAgent.listIncomingQuestions());
      } else if (method === 'POST' && pathname === '/stop') {
        sendJSON(200, { message: 'Stopping daemon...' });
        Logger.info('Daemon: Stop requested');

        // Graceful shutdown
        await ceoAgent.stop();

        if (fs.existsSync(PID_FILE)) {
          fs.unlinkSync(PID_FILE);
        }

        process.exit(0);
      } else {
        sendJSON(404, { error: 'Not Found' });
      }
    } catch (error) {
      Logger.error('Daemon: Error processing request', {
        url,
        error: error instanceof Error ? error.message : String(error),
      });
      sendJSON(500, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  server.listen(PORT, 'localhost', () => {
    Logger.info(`Daemon: Server listening on http://localhost:${PORT}`);
  });

  // Handle termination signals
  const shutdown = async () => {
    Logger.info('Daemon: Received shutdown signal');
    try {
      if (ceoAgent.getStatus().isActive) {
        await ceoAgent.stop();
      }
    } catch {
      // Ignore errors during shutdown
    }

    if (fs.existsSync(PID_FILE)) {
      fs.unlinkSync(PID_FILE);
    }
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch(err => {
  console.error('Failed to start daemon server:', err);
  process.exit(1);
});

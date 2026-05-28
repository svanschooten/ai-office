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
      if (method === 'GET' && url === '/status') {
        sendJSON(200, ceoAgent.getStatus());
      } else if (method === 'POST' && url === '/task') {
        const body = await getBody();
        const taskId = await ceoAgent.submitTask(body.description);
        sendJSON(200, { taskId });
      } else if (method === 'POST' && url === '/approve') {
        const body = await getBody();
        await ceoAgent.approveTeam(body.teamId);
        sendJSON(200, { success: true });
      } else if (method === 'POST' && url === '/reject') {
        const body = await getBody();
        await ceoAgent.rejectTeam(body.teamId);
        sendJSON(200, { success: true });
      } else if (method === 'POST' && url === '/stop') {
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

import * as http from 'http';
import { TaskId } from '../shared/types';
import { RequestOptions } from 'node:http';

const PORT = process.env.AI_OFFICE_PORT
  ? parseInt(process.env.AI_OFFICE_PORT)
  : 5300;

/**
 * Client for communicating with the AI.Office daemon
 */
export class DaemonClient {
  private static instance: DaemonClient | null = null;

  private constructor() {}

  public static getInstance(): DaemonClient {
    if (!this.instance) {
      this.instance = new DaemonClient();
    }
    return this.instance;
  }

  /**
   * Check if the daemon is running
   */
  async isRunning(): Promise<boolean> {
    try {
      await this.getStatus();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get the current status from the daemon
   */
  async getStatus(): Promise<any> {
    return this.request('GET', '/status');
  }

  /**
   * Submit a task to the daemon
   */
  async submitTask(params: {
    description: string;
    name?: string;
    rootDirectory: string;
  }): Promise<{ taskId: TaskId; taskUrl: string }> {
    return this.request('POST', '/task', params);
  }

  /**
   * Re-evaluate a task based on the task.md file
   */
  async reEvaluateTask(taskId: TaskId): Promise<{ success: boolean }> {
    return this.request('POST', `/tasks/${taskId}/re-evaluate`);
  }

  /**
   * Approve a plan for a task
   */
  async approvePlan(taskId: TaskId): Promise<{ success: boolean }> {
    return this.request('POST', `/tasks/${taskId}/approve-plan`);
  }

  /**
   * Approve a team proposal
   */
  async approveTeam(teamId: string): Promise<{ success: boolean }> {
    return this.request('POST', '/approve', { teamId });
  }

  /**
   * Reject a team proposal
   */
  async rejectTeam(teamId: string): Promise<{ success: boolean }> {
    return this.request('POST', '/reject', { teamId });
  }

  /**
   * Stop the daemon
   */
  async stopDaemon(): Promise<{ message: string }> {
    return this.request('POST', '/stop');
  }

  /**
   * List all backends
   */
  async listBackends(): Promise<any[]> {
    return this.request('GET', '/backends');
  }

  /**
   * Add a new backend
   */
  async addBackend(id: string, config: any): Promise<any> {
    return this.request('POST', '/backends', { id, ...config });
  }

  /**
   * Get a backend by ID
   */
  async getBackend(id: string): Promise<any> {
    return this.request('GET', `/backends/${id}`);
  }

  /**
   * Update a backend
   */
  async updateBackend(id: string, update: any): Promise<any> {
    return this.request('PATCH', `/backends/${id}`, update);
  }

  /**
   * List all tasks
   */
  async listTasks(): Promise<any[]> {
    return this.request('GET', '/tasks');
  }

  /**
   * Get a task by ID
   */
  async getTask(id: TaskId): Promise<any> {
    return this.request('GET', `/tasks/${id}`);
  }

  /**
   * Update a task
   */
  async updateTask(id: TaskId, update: any): Promise<any> {
    return this.request('PATCH', `/tasks/${id}`, update);
  }

  /**
   * Pause a task
   */
  async pauseTask(id: TaskId): Promise<any> {
    return this.request('POST', `/tasks/${id}/pause`);
  }

  /**
   * Delete a task
   */
  async deleteTask(id: TaskId): Promise<{ success: boolean }> {
    return this.request('DELETE', `/tasks/${id}`);
  }

  /**
   * Get the team for a task
   */
  async getTaskTeam(taskId: TaskId): Promise<any> {
    return this.request('GET', `/tasks/${taskId}/team`);
  }

  /**
   * Update the team for a task
   */
  async updateTaskTeam(taskId: TaskId, update: any): Promise<any> {
    return this.request('PATCH', `/tasks/${taskId}/team`, update);
  }

  /**
   * List incoming questions
   */
  async listQuestions(): Promise<any[]> {
    return this.request('GET', '/questions');
  }

  /**
   * Helper to make HTTP requests to the daemon
   */
  private request(method: string, path: string, body?: any): Promise<any> {
    return new Promise((resolve, reject) => {
      const options: RequestOptions | string | null = {
        _defaultAgent: undefined,
        agent: undefined,
        auth: undefined,
        createConnection: undefined,
        defaultPort: undefined,
        family: undefined,
        hints: undefined,
        host: undefined,
        insecureHTTPParser: undefined,
        joinDuplicateHeaders: undefined,
        localAddress: undefined,
        localPort: undefined,
        lookup: undefined,
        maxHeaderSize: undefined,
        protocol: undefined,
        setDefaultHeaders: undefined,
        setHost: undefined,
        signal: undefined,
        socketPath: undefined,
        timeout: undefined,
        uniqueHeaders: undefined,
        hostname: 'localhost',
        port: PORT,
        path,
        method,
        headers: {
          'Content-Type': 'application/json',
        },
      };

      const req = http.request(options, res => {
        let responseBody = '';
        res.on('data', chunk => {
          responseBody += chunk.toString();
        });
        res.on('end', () => {
          try {
            const data = JSON.parse(responseBody || '{}');
            if (
              res.statusCode &&
              res.statusCode >= 200 &&
              res.statusCode < 300
            ) {
              resolve(data);
            } else {
              reject(new Error(data.error || `HTTP ${res.statusCode}`));
            }
          } catch {
            reject(new Error(`Failed to parse response: ${responseBody}`));
          }
        });
      });

      req.on('error', err => {
        reject(err);
      });

      if (body) {
        req.write(JSON.stringify(body));
      }
      req.end();
    });
  }
}

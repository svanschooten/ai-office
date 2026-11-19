import * as http from 'http';
import { ProjectId } from '../shared/types';
import { RequestOptions } from 'node:http';
import type { ExecutionStatus } from '../execution/service';

const PORT = process.env.AI_OFFICE_PORT
  ? parseInt(process.env.AI_OFFICE_PORT)
  : 5300;
/** Daemon address; set it when the daemon binds something other than 127.0.0.1. */
const HOST = (
  process.env.AI_OFFICE_HOST !== undefined && process.env.AI_OFFICE_HOST !== ''
    ? process.env.AI_OFFICE_HOST
    : '127.0.0.1'
).replace(/^\[|\]$/g, '');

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
   * Liveness check: exposes no data
   */
  async getHealth(): Promise<{ status: string }> {
    return this.request('GET', '/health');
  }

  /**
   * Check if the daemon is running
   */
  async isRunning(): Promise<boolean> {
    try {
      await this.getHealth();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get the current status from the daemon
   */
  async getStatus(): Promise<any> {
    return this.request('GET', '/office/status');
  }

  /**
   * Get the execution sandbox status from the daemon
   */
  async getExecutionStatus(): Promise<ExecutionStatus> {
    return this.request('GET', '/office/execution');
  }

  /**
   * Submit a project to the daemon
   */
  async submitProject(params: {
    description: string;
    name?: string;
    rootDirectory: string;
  }): Promise<{ projectId: ProjectId; projectUrl: string }> {
    return this.request('POST', '/projects/project', params);
  }

  /**
   * Re-evaluate a project based on the project.md file
   */
  async reEvaluateProject(projectId: ProjectId): Promise<{ success: boolean }> {
    return this.request('POST', `/projects/${projectId}/re-evaluate`);
  }

  /**
   * Approve a plan for a project
   */
  async approveProjectPlan(
    projectId: ProjectId
  ): Promise<{ success: boolean }> {
    return this.request('POST', `/projects/${projectId}/approve-plan`);
  }

  /**
   * Approve a team proposal
   */
  async approveTeam(teamId: string): Promise<{ success: boolean }> {
    return this.request('POST', '/teams/approve', { teamId });
  }

  /**
   * Reject a team proposal
   */
  async rejectTeam(teamId: string): Promise<{ success: boolean }> {
    return this.request('POST', '/teams/reject', { teamId });
  }

  /**
   * Stop the daemon
   */
  async stopDaemon(): Promise<{ message: string }> {
    return this.request('POST', '/office/stop');
  }

  /**
   * List all backends
   */
  async listBackends(): Promise<any[]> {
    return this.request('GET', '/office/backends');
  }

  /**
   * Add a new backend
   */
  async addBackend(id: string, config: any): Promise<any> {
    return this.request('POST', '/office/backends', { id, ...config });
  }

  /**
   * Update a backend. A `null` value removes that field.
   */
  async updateBackend(
    id: string,
    update: Record<string, unknown>
  ): Promise<unknown> {
    return this.request(
      'PATCH',
      `/office/backends/${encodeURIComponent(id)}`,
      update
    );
  }

  /**
   * List all projects
   */
  async listProjects(): Promise<any[]> {
    return this.request('GET', '/projects');
  }

  /**
   * Get a project by ID
   */
  async getProject(id: ProjectId): Promise<any> {
    return this.request('GET', `/projects/${id}`);
  }

  /**
   * Pause a project
   */
  async pauseProject(id: ProjectId): Promise<any> {
    return this.request('POST', `/projects/${id}/pause`);
  }

  /**
   * Resume a project
   */
  async resumeProject(id: ProjectId): Promise<{ success: boolean }> {
    return this.request('POST', `/projects/${id}/resume`);
  }

  /**
   * Delete a project
   */
  async deleteProject(id: ProjectId): Promise<{ success: boolean }> {
    return this.request('DELETE', `/projects/${id}`);
  }

  /**
   * List incoming questions
   */
  async listInbox(): Promise<any[]> {
    return this.request('GET', '/inbox');
  }

  /**
   * Respond to an inbox item
   */
  async respondToInbox(
    messageId: string,
    response: string
  ): Promise<{ success: boolean }> {
    await this.request('POST', '/inbox/respond', { messageId, response });
    return { success: true };
  }

  /**
   * Dismiss an inbox item
   */
  async dismissInboxItem(messageId: string): Promise<{ success: boolean }> {
    await this.request('POST', '/inbox/dismiss', { messageId });
    return { success: true };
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
        hostname: HOST,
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

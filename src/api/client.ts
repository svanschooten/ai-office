import type { ProjectBudget } from '../core/types';
import type { Task } from '../core/tasks';
import type { ProposalOperation, TeamProposal } from '../core/team-proposal';
import type { UsageReport } from '../runtime/budget-service';
import * as http from 'http';
import * as https from 'https';
import { getAIOfficeHome } from '../core/paths';
import { PinnedAgent } from './pinned-agent';
import { DaemonClientOptions, resolveTarget, Target } from './target';
export type { DaemonClientOptions } from './target';
import { ModelInfo, Project, ProjectId } from '../core/types';
import type { ExecutionStatus } from '../runtime/execution/service';
import type { BackendTestResult } from '../runtime/backends/backend-service';

const nonEmpty = (value: string | undefined) =>
  value !== '' ? value : undefined;

/**
 * The daemon the environment names: `AI_OFFICE_URL` (or `AI_OFFICE_HOST` and
 * `AI_OFFICE_PORT`), `AI_OFFICE_TOKEN`, `AI_OFFICE_FINGERPRINT` and
 * `AI_OFFICE_SOCKET`. Without an address, the current context or this
 * machine's daemon.
 */
export function clientOptionsFromEnv(
  env: NodeJS.ProcessEnv = process.env
): DaemonClientOptions {
  return {
    url: nonEmpty(env.AI_OFFICE_URL),
    // Set the host when the daemon binds something other than 127.0.0.1
    host: nonEmpty(env.AI_OFFICE_HOST),
    port:
      nonEmpty(env.AI_OFFICE_PORT) === undefined
        ? undefined
        : parseInt(env.AI_OFFICE_PORT!),
    token: nonEmpty(env.AI_OFFICE_TOKEN),
    fingerprint: nonEmpty(env.AI_OFFICE_FINGERPRINT),
    socketPath: nonEmpty(env.AI_OFFICE_SOCKET),
    home: getAIOfficeHome(env),
  };
}

/** A command that controls a worker. */
export type WorkerCommand = 'pause' | 'resume' | 'terminate';

/** A worker as `GET /workers` lists it. */
export interface WorkerSummary {
  id: string;
  name: string;
  position: string;
  projectId?: string | undefined;
  status?: string | undefined;
  /** Why it is `waiting`: for a `reply` or for `capacity`. */
  waitReason?: string | null | undefined;
}

export interface PositionSummary {
  id: string;
  name: string;
  description?: string;
  role: string;
  level: string;
  version: string;
  file: string;
  warnings: string[];
}

const API = '/api/v1';

/** A token as the API shows it. */
export interface TokenSummary {
  id: string;
  name: string;
  scopes: string[];
  projects?: string[] | undefined;
  bootstrap: boolean;
  createdAt: string;
  lastUsedAt?: string | undefined;
  expiresAt?: string | undefined;
  revokedAt?: string | undefined;
}

/** The most items one page may hold. */
const PAGE_SIZE = 200;

/** An error the daemon answered with. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The API's error code, e.g. `invalid_transition`. */
    readonly code?: string | undefined
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

const proposalPath = (id: string) =>
  `/projects/${encodeURIComponent(id)}/team-proposal`;

const projectQuery = (project: string | undefined) =>
  project === undefined ? '' : `?project=${encodeURIComponent(project)}`;

/**
 * Client for communicating with the AI.Office daemon
 */
export class DaemonClient {
  constructor(private readonly options: DaemonClientOptions = {}) {}

  /** Looked up for each request: a starting daemon records where it is. */
  private target(): Target {
    return resolveTarget(this.options);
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
   * List the active workers and what they are doing
   */
  async listWorkers(): Promise<WorkerSummary[]> {
    return this.list('/workers');
  }

  /**
   * Pause, resume or terminate a worker, by id or name
   */
  async controlWorker(
    target: string,
    command: WorkerCommand
  ): Promise<{ success: boolean; id: string }> {
    return this.request(
      'POST',
      `/workers/${encodeURIComponent(target)}/${command}`
    );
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
    return this.request('POST', '/projects', params);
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

  /** Approve or reject staff proposed for a running team. */
  async answerStaffRequest(
    requestId: string,
    decision: 'approve' | 'reject'
  ): Promise<{ success: boolean }> {
    return this.request(
      'POST',
      `/staff-requests/${encodeURIComponent(requestId)}/${decision}`
    );
  }

  /** Whether the daemon runs on this machine. */
  get isLocal(): boolean {
    return this.target().local;
  }

  /** Access tokens. */
  async listTokens(): Promise<TokenSummary[]> {
    return this.list('/tokens');
  }

  /** A new token; the answer is the only place it is shown. */
  async createToken(input: {
    name: string;
    scopes: string[];
    projects?: string[] | undefined;
    expiresAt?: string | undefined;
  }): Promise<TokenSummary & { token: string }> {
    return this.request('POST', '/tokens', input);
  }

  async revokeToken(id: string): Promise<{ success: boolean }> {
    return this.request('DELETE', `/tokens/${encodeURIComponent(id)}`);
  }

  /**
   * Stop the daemon
   */
  async stopDaemon(): Promise<{
    message: string;
    /** The daemon's process, which exits once it has stopped. */
    pid?: number;
    /** How long it may wind down running turns. */
    shutdownSeconds?: number;
  }> {
    return this.request('POST', '/office/stop');
  }

  /**
   * List all backends
   */
  async listBackends(): Promise<any[]> {
    return this.list('/backends');
  }

  /**
   * Add a new backend
   */
  async addBackend(id: string, config: any): Promise<any> {
    return this.request('POST', '/backends', { id, ...config });
  }

  /**
   * List the models a backend offers
   */
  async listBackendModels(id: string): Promise<ModelInfo[]> {
    return this.list(`/backends/${encodeURIComponent(id)}/models`);
  }

  /**
   * Resume the agents paused because a backend could not be used
   */
  async resumeBackend(id: string): Promise<{ resumed: boolean }> {
    return this.request('POST', `/backends/${encodeURIComponent(id)}/resume`);
  }

  /**
   * Check that a backend answers
   */
  async testBackend(id: string): Promise<BackendTestResult> {
    return this.request('POST', `/backends/${encodeURIComponent(id)}/test`);
  }

  /**
   * Update a backend. A `null` value removes that field.
   */
  async updateBackend(
    id: string,
    update: Record<string, unknown>
  ): Promise<unknown> {
    return this.request('PATCH', `/backends/${encodeURIComponent(id)}`, update);
  }

  /** Position templates, with a project's own when named. */
  async listPositions(project?: string): Promise<{
    positions: PositionSummary[];
    invalid: { file: string; level: string; error: string }[];
  }> {
    let invalid: { file: string; level: string; error: string }[] = [];
    const positions = await this.list<PositionSummary>(
      `/positions${projectQuery(project)}`,
      page => {
        invalid = page.invalid as typeof invalid;
      }
    );
    return { positions, invalid };
  }

  /** A position template with its YAML source. */
  async getPosition(
    id: string,
    project?: string
  ): Promise<PositionSummary & { yaml: string }> {
    return this.request(
      'GET',
      `/positions/${encodeURIComponent(id)}${projectQuery(project)}`
    );
  }

  /** Save a custom template in the user's folder. */
  async savePosition(
    yaml: string,
    overwrite = false
  ): Promise<PositionSummary> {
    return this.request('POST', '/positions', { yaml, overwrite });
  }

  /** Move a worker to the latest version of its template. */
  async reloadWorker(
    target: string
  ): Promise<{ id: string; from?: string; to: string }> {
    return this.request(
      'POST',
      `/workers/${encodeURIComponent(target)}/reload`
    );
  }

  /**
   * List all projects
   */
  async listProjects(): Promise<any[]> {
    return this.list('/projects');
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

  /** A project's team proposal, one slot per hire. */
  async getTeamProposal(id: ProjectId): Promise<TeamProposal> {
    return this.request('GET', proposalPath(id));
  }

  /** Change a team proposal; `dryRun` only shows the result. */
  async changeTeamProposal(
    id: ProjectId,
    operations: readonly ProposalOperation[],
    dryRun = false
  ): Promise<TeamProposal> {
    return this.request('PATCH', proposalPath(id), {
      operations,
      dry_run: dryRun,
    });
  }

  async approveTeamProposal(
    id: ProjectId,
    budget?: ProjectBudget
  ): Promise<{ success: boolean }> {
    return this.request('POST', `${proposalPath(id)}/approve`, { budget });
  }

  /** Turn a proposal down; with a reason, the CEO makes a new one. */
  async rejectTeamProposal(
    id: ProjectId,
    reason?: string
  ): Promise<{ success: boolean }> {
    return this.request('POST', `${proposalPath(id)}/reject`, { reason });
  }

  /** A project's task board. */
  async listTasks(id: ProjectId): Promise<Task[]> {
    return this.list(`/projects/${encodeURIComponent(id)}/tasks`);
  }

  /** Archive a project that has ended. */
  async archiveProject(id: ProjectId): Promise<Project> {
    return this.request('POST', `/projects/${id}/archive`);
  }

  /**
   * Change what a project may spend
   */
  async setProjectBudget(id: ProjectId, budget: ProjectBudget): Promise<any> {
    return this.request('PUT', `/projects/${id}/budget`, budget);
  }

  /**
   * Token usage and estimated cost
   */
  async getUsage(
    filter: { project?: string | undefined; since?: string | undefined } = {}
  ): Promise<UsageReport> {
    const query = new URLSearchParams(
      Object.entries(filter).filter(
        (entry): entry is [string, string] => entry[1] !== undefined
      )
    ).toString();
    return this.request('GET', `/usage${query === '' ? '' : `?${query}`}`);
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
    return this.list('/inbox');
  }

  /**
   * Respond to an inbox item
   */
  async respondToInbox(
    messageId: string,
    response: string
  ): Promise<{ success: boolean }> {
    await this.request(
      'POST',
      `/inbox/${encodeURIComponent(messageId)}/respond`,
      { response }
    );
    return { success: true };
  }

  /**
   * Dismiss an inbox item
   */
  async dismissInboxItem(messageId: string): Promise<{ success: boolean }> {
    await this.request(
      'POST',
      `/inbox/${encodeURIComponent(messageId)}/dismiss`
    );
    return { success: true };
  }

  /** Every item of a list, page by page. */
  private async list<T = any>(
    path: string,
    seen: (page: Record<string, unknown>) => void = () => undefined
  ): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | undefined;
    do {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (cursor !== undefined) query.set('cursor', cursor);
      const page = await this.request(
        'GET',
        `${path}${path.includes('?') ? '&' : '?'}${query.toString()}`
      );
      items.push(...(page.items as T[]));
      seen(page);
      cursor = page.nextCursor as string | undefined;
    } while (cursor !== undefined);
    return items;
  }

  /**
   * Helper to make HTTP requests to the daemon
   */
  private request(method: string, path: string, body?: any): Promise<any> {
    return new Promise((resolve, reject) => {
      const target = this.target();
      const options: https.RequestOptions = {
        ...(target.socketPath === undefined
          ? { hostname: target.host, port: target.port }
          : { socketPath: target.socketPath }),
        path: `${API}${path}`,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(target.token === undefined
            ? {}
            : { Authorization: `Bearer ${target.token}` }),
        },
        ...(target.fingerprint === undefined
          ? {}
          : { agent: new PinnedAgent(target.fingerprint) }),
      };

      const transport = target.secure ? https : http;
      const req = transport.request(options, res => {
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
              reject(
                new ApiRequestError(
                  data.error?.message ?? `HTTP ${res.statusCode}`,
                  res.statusCode ?? 0,
                  data.error?.code
                )
              );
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

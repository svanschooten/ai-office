import * as path from 'path';
import { Project, ProjectId } from '../shared/types';
import { loadBackendsConfig, saveBackendsConfig } from '../data/config/loader';
import { BackendSchema } from '../data/config/schemas';
import { AIOfficeError } from '../shared/errors';

import { getConfigDir } from '../shared/paths';

/**
 * Office class manages the administrative state of AI.Office
 * including backends, projects, and questions.
 */
export class Office {
  private projects: Map<ProjectId, Project> = new Map();
  private backendsConfigPath: string;

  constructor(projectRoot: string) {
    this.backendsConfigPath = path.join(getConfigDir(projectRoot), 'backends.yaml');
  }

  /**
   * List all backends
   */
  public listBackends() {
    const config = loadBackendsConfig(this.backendsConfigPath);
    return Object.entries(config.backends).map(([id, backend]) => ({
      id,
      ...backend,
    }));
  }

  /**
   * Get a backend by ID
   */
  public getBackend(id: string) {
    const config = loadBackendsConfig(this.backendsConfigPath);
    const backend = config.backends[id];
    if (!backend) return undefined;
    return { id, ...backend };
  }

  /**
   * Add a new backend
   */
  public addBackend(id: string, backend: Record<string, unknown>) {
    const config = loadBackendsConfig(this.backendsConfigPath);

    if (config.backends[id]) {
      throw new AIOfficeError(`Backend already exists: ${id}`);
    }

    // Validate with schema
    config.backends[id] = BackendSchema.parse(backend);

    saveBackendsConfig(this.backendsConfigPath, config);
    return { id, ...config.backends[id] };
  }

  /**
   * Update a backend
   */
  public updateBackend(id: string, update: Record<string, unknown>) {
    const config = loadBackendsConfig(this.backendsConfigPath);

    if (!config.backends[id]) {
      throw new AIOfficeError(`Backend not found: ${id}`);
    }

    config.backends[id] = { ...config.backends[id], ...update };
    // Validate with schema
    BackendSchema.parse(config.backends[id]);

    saveBackendsConfig(this.backendsConfigPath, config);
    return { id, ...config.backends[id] };
  }

  /**
   * List all projects
   */
  public listProjects(): Project[] {
    return Array.from(this.projects.values());
  }

  /**
   * Get a project by ID
   */
  public getProject(id: ProjectId): Project | undefined {
    return this.projects.get(id);
  }

  /**
   * Add a new project
   */
  public addProject(project: Project): void {
    this.projects.set(project.id, project);
  }

  /**
   * Update a project
   */
  public updateProject(id: ProjectId, update: Partial<Project>): Project {
    const project = this.projects.get(id);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${id}`);
    }

    Object.assign(project, update);
    project.updatedAt = new Date().toISOString();
    return project;
  }

  /**
   * Pause a project
   */
  public pauseProject(id: ProjectId): Project {
    const project = this.projects.get(id);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${id}`);
    }
    project.status = 'paused';
    project.updatedAt = new Date().toISOString();
    return project;
  }

  /**
   * Delete a project
   */
  public deleteProject(id: ProjectId): void {
    this.projects.delete(id);
  }
}

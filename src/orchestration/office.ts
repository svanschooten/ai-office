import * as path from 'path';
import { Task, TaskId } from '../shared/types';
import { loadBackendsConfig, saveBackendsConfig } from '../data/config/loader';
import { BackendSchema } from '../data/config/schemas';
import { AIOfficeError } from '../shared/errors';

/**
 * Office class manages the administrative state of AI.Office
 * including backends, tasks, and questions.
 */
export class Office {
  private tasks: Map<TaskId, Task> = new Map();
  private backendsConfigPath: string;

  constructor(projectRoot: string) {
    this.backendsConfigPath = path.join(projectRoot, 'config', 'backends.yaml');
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
   * List all tasks
   */
  public listTasks(): Task[] {
    return Array.from(this.tasks.values());
  }

  /**
   * Get a task by ID
   */
  public getTask(id: TaskId): Task | undefined {
    return this.tasks.get(id);
  }

  /**
   * Add a new task
   */
  public addTask(task: Task): void {
    this.tasks.set(task.id, task);
  }

  /**
   * Update a task
   */
  public updateTask(id: TaskId, update: Partial<Task>): Task {
    const task = this.tasks.get(id);
    if (!task) {
      throw new AIOfficeError(`Task not found: ${id}`);
    }

    Object.assign(task, update);
    task.updatedAt = new Date().toISOString();
    return task;
  }

  /**
   * Pause a task
   */
  public pauseTask(id: TaskId): Task {
    const task = this.tasks.get(id);
    if (!task) {
      throw new AIOfficeError(`Task not found: ${id}`);
    }
    task.status = 'paused';
    task.updatedAt = new Date().toISOString();
    return task;
  }

  /**
   * Delete a task
   */
  public deleteTask(id: TaskId): void {
    this.tasks.delete(id);
  }
}

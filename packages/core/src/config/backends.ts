import { z } from 'zod';
import { BackendSchema, BackendsConfigSchema } from './schemas';
import { saveBackendsConfig } from './loader';
import { redactBackend } from './secrets';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { canonicalJson } from '../events';

export type BackendConfig = z.infer<typeof BackendSchema>;
export type BackendsConfig = z.infer<typeof BackendsConfigSchema>;

function parseBackend(value: unknown): BackendConfig {
  const result = BackendSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new ValidationError(
      issue?.path.join('.') || 'backend',
      result.error.issues.map(i => i.message).join('; ')
    );
  }
  return result.data;
}

/**
 * The configured backends. Changes are validated, kept
 * in memory and written through to `backends.yaml` (when a file is given).
 */
export class BackendsStore {
  private config: BackendsConfig;
  private readonly listeners = new Set<(id: string) => void>();

  constructor(
    config: BackendsConfig,
    private readonly filePath?: string
  ) {
    this.config = { ...config, backends: { ...config.backends } };
  }

  /** The raw backend config, secrets included. For runtime use only. */
  get(id: string): BackendConfig | undefined {
    return this.config.backends[id];
  }

  ids(): string[] {
    return Object.keys(this.config.backends);
  }

  /** All backends, secrets redacted. */
  listRedacted() {
    return Object.entries(this.config.backends).map(([id, backend]) =>
      redactBackend(id, backend)
    );
  }

  getRedacted(id: string) {
    const backend = this.config.backends[id];
    return backend === undefined ? undefined : redactBackend(id, backend);
  }

  /** Told of each backend whose config changes. */
  onChange(listener: (id: string) => void): void {
    this.listeners.add(listener);
  }

  /**
   * Take on the config as it is in the file now; returns the ids of the
   * backends that were added, changed or removed.
   */
  replace(config: BackendsConfig): string[] {
    const before = this.config.backends;
    const changed = Array.from(
      new Set([...Object.keys(before), ...Object.keys(config.backends)])
    ).filter(
      id => canonicalJson(before[id]) !== canonicalJson(config.backends[id])
    );
    this.config = { ...config, backends: { ...config.backends } };
    for (const id of changed) this.notify(id);
    return changed;
  }

  add(id: string, backend: Record<string, unknown>) {
    if (this.config.backends[id]) {
      throw new ConflictError(`Backend already exists: ${id}`);
    }
    return this.put(id, parseBackend(backend));
  }

  /** Merge an update; `null` removes a field, e.g. `{ api_key: null }`. */
  update(id: string, update: Record<string, unknown>) {
    const current = this.config.backends[id];
    if (!current) {
      throw new NotFoundError('Backend', id);
    }
    const merged: Record<string, unknown> = { ...current, ...update };
    for (const [key, value] of Object.entries(update)) {
      if (value === null) delete merged[key];
    }
    // Store what the schema accepts, not the raw request body
    return this.put(id, parseBackend(merged));
  }

  /** Remove a backend; whether it is in use is the caller's to check. */
  remove(id: string): void {
    if (!this.config.backends[id]) {
      throw new NotFoundError('Backend', id);
    }
    const next = { ...this.config, backends: { ...this.config.backends } };
    delete next.backends[id];
    if (this.filePath !== undefined) saveBackendsConfig(this.filePath, next);
    this.config = next;
    this.notify(id);
  }

  private put(id: string, backend: BackendConfig) {
    const next = { ...this.config, backends: { ...this.config.backends } };
    next.backends[id] = backend;
    if (this.filePath !== undefined) saveBackendsConfig(this.filePath, next);
    this.config = next;
    this.notify(id);
    return redactBackend(id, backend);
  }

  private notify(id: string): void {
    for (const listener of this.listeners) listener(id);
  }
}

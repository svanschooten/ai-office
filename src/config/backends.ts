import { z } from 'zod';
import {
  BackendSchema,
  BackendsConfigSchema,
} from '../data/config/schemas';
import { saveBackendsConfig } from '../data/config/loader';
import { redactBackend } from '../data/config/secrets';
import { AIOfficeError } from '../shared/errors';

export type BackendConfig = z.infer<typeof BackendSchema>;
export type BackendsConfig = z.infer<typeof BackendsConfigSchema>;

/**
 * The configured backends, read once at startup. Changes are validated, kept
 * in memory and written through to `backends.yaml` (when a file is given).
 */
export class BackendsStore {
  private config: BackendsConfig;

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

  add(id: string, backend: Record<string, unknown>) {
    if (this.config.backends[id]) {
      throw new AIOfficeError(`Backend already exists: ${id}`);
    }
    return this.put(id, BackendSchema.parse(backend));
  }

  /** Merge an update; `null` removes a field, e.g. `{ api_key: null }`. */
  update(id: string, update: Record<string, unknown>) {
    const current = this.config.backends[id];
    if (!current) {
      throw new AIOfficeError(`Backend not found: ${id}`);
    }
    const merged: Record<string, unknown> = { ...current, ...update };
    for (const [key, value] of Object.entries(update)) {
      if (value === null) delete merged[key];
    }
    // Store what the schema accepts, not the raw request body
    return this.put(id, BackendSchema.parse(merged));
  }

  private put(id: string, backend: BackendConfig) {
    const next = { ...this.config, backends: { ...this.config.backends } };
    next.backends[id] = backend;
    if (this.filePath !== undefined) saveBackendsConfig(this.filePath, next);
    this.config = next;
    return redactBackend(id, backend);
  }
}

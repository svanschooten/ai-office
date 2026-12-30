import { z } from 'zod';
import { BackendSchema, BackendsConfigSchema } from './schemas';
import { saveBackendsConfig } from './loader';
import {
  DEFAULT_URLS,
  PROVIDERS,
  findProvider,
  isLocalServer,
} from './providers';
import { checkKeyVariable } from './key-variables';
import { redactBackend, resolveApiKey } from './secrets';
import type { SecretStore } from './secret-store';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { canonicalJson } from '../events';
import { nonEmpty } from '../text';

export type BackendConfig = z.infer<typeof BackendSchema>;
export type BackendsConfig = z.infer<typeof BackendsConfigSchema>;

/** Whether it names the provider's own variable, for the provider's own server. */
export function usesOwnVariable(backend: BackendConfig): boolean {
  return PROVIDERS.some(
    p =>
      p.env === backend.api_key_env &&
      serverOf({ type: p.type }) === serverOf(backend)
  );
}

function parseBackend(value: unknown): BackendConfig {
  const result = BackendSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new ValidationError(
      nonEmpty(issue?.path.join('.')) ?? 'backend',
      result.error.issues.map(i => i.message).join('; ')
    );
  }
  return result.data;
}

/**
 * The server a backend's key is sent to: scheme, host and port. Another path
 * is the same server; http instead of https is not, as others can then read
 * the key on its way.
 */
export function serverOf(backend: Pick<BackendConfig, 'type' | 'url'>): string {
  const own = backend.url === undefined || backend.url === '';
  if (own && backend.type === 'fake') return 'fake';
  const url = own
    ? DEFAULT_URLS[backend.type as keyof typeof DEFAULT_URLS]
    : backend.url!;
  const { protocol, host } = new URL(url);
  return `${protocol}//${host}`;
}

/**
 * Without any key, the model client takes the one in the provider's own
 * variable for the provider's own server. Named here, so that it is shown.
 */
function withProviderVariable(backend: BackendConfig): BackendConfig {
  if (nonEmpty(backend.url) !== undefined) return backend;
  if (resolveApiKey(backend) !== undefined) return backend;
  const env = findProvider(backend.type)?.env;
  return env === undefined || nonEmpty(process.env[env]) === undefined
    ? backend
    : { ...backend, api_key_env: env };
}

/**
 * The configured backends. Changes are validated, kept
 * in memory and written through to `backends.yaml` (when a file is given).
 * With a secret store, a key given through `add` or `update` is kept there
 * instead of in `backends.yaml`. A key stays with the server it was given for:
 * a change that sends it to another one must give it again. A change that
 * names a variable for the key, or sends the named one to another server, is
 * held to the list in `key-variables.ts`.
 */
export class BackendsStore {
  private config: BackendsConfig;
  /** The stored key of each backend when it last changed. */
  private readonly keys = new Map<string, string | undefined>();
  private readonly listeners = new Set<(id: string) => void>();

  constructor(
    config: BackendsConfig,
    private readonly filePath?: string,
    private readonly secrets?: SecretStore,
    private readonly keyVariablesFile?: string
  ) {
    this.config = { ...config, backends: { ...config.backends } };
    for (const id of this.ids()) this.keys.set(id, secrets?.backendKey(id));
  }

  /**
   * The backend config with its key: from `secrets.yaml` if stored there,
   * else as in `backends.yaml`. For runtime use only.
   */
  get(id: string): BackendConfig | undefined {
    const backend = this.config.backends[id];
    const stored = this.secrets?.backendKey(id);
    return backend === undefined
      ? undefined
      : withProviderVariable(
          stored === undefined ? backend : { ...backend, api_key: stored }
        );
  }

  ids(): string[] {
    return Object.keys(this.config.backends);
  }

  /** All backends, secrets redacted. */
  listRedacted() {
    return Object.entries(this.config.backends).map(([id, backend]) =>
      this.redact(id, backend)
    );
  }

  getRedacted(id: string) {
    const backend = this.config.backends[id];
    return backend === undefined ? undefined : this.redact(id, backend);
  }

  /** Told of each backend whose config changes. */
  onChange(listener: (id: string) => void): void {
    this.listeners.add(listener);
  }

  /**
   * Take on the config as it is in the file now; returns the ids of the
   * backends that were added, changed or removed, or whose stored key was.
   */
  replace(config: BackendsConfig): string[] {
    const before = this.config.backends;
    const changed = Array.from(
      new Set([...Object.keys(before), ...Object.keys(config.backends)])
    ).filter(
      id =>
        canonicalJson(before[id]) !== canonicalJson(config.backends[id]) ||
        this.keys.get(id) !== this.secrets?.backendKey(id)
    );
    this.config = { ...config, backends: { ...config.backends } };
    for (const id of changed) this.notify(id);
    return changed;
  }

  add(id: string, backend: Record<string, unknown>) {
    if (this.config.backends[id]) {
      throw new ConflictError(`Backend already exists: ${id}`);
    }
    const { key, rest } = this.takeKey(backend);
    const parsed = parseBackend(rest);
    // Left by a backend that was taken out of backends.yaml by hand; which
    // server it was for is not known, but the provider's own is safe
    if (
      key === undefined &&
      this.secrets?.backendKey(id) !== undefined &&
      serverOf(parsed) !== serverOf({ type: parsed.type })
    ) {
      throw new ValidationError(
        'api_key',
        `secrets.yaml still has a key for ${id}, which is not sent to ${serverOf(parsed)} unasked: give the key again, or take it out of secrets.yaml`
      );
    }
    this.checkVariable(parsed);
    return this.withKey(id, key, () => this.put(id, parsed));
  }

  /** Merge an update; `null` removes a field, e.g. `{ api_key: null }`. */
  update(id: string, update: Record<string, unknown>) {
    const current = this.config.backends[id];
    if (!current) {
      throw new NotFoundError('Backend', id);
    }
    const { key, rest } = this.takeKey(update);
    const merged: Record<string, unknown> = { ...current, ...rest };
    for (const [field, value] of Object.entries(rest)) {
      if (value === null) delete merged[field];
    }
    // A key given or cleared replaces a literal one in backends.yaml
    if (key !== undefined) delete merged['api_key'];
    // Store what the schema accepts, not the raw request body
    const parsed = parseBackend(merged);
    const from = serverOf(current);
    const to = serverOf(parsed);
    // What one provider says of its models is not true of another's
    if (from !== to && update['private_models'] === undefined) {
      delete parsed.private_models;
    }
    // Also one that api_key_env outranks now: the variable can go away
    if (
      from !== to &&
      update['api_key'] === undefined &&
      this.hasStoredKey(id)
    ) {
      throw new ValidationError(
        'api_key',
        `the key of ${id} was given for ${from} and is not sent to ${to} unasked: give the key again, or remove it`
      );
    }
    if (parsed.api_key_env !== current.api_key_env || from !== to) {
      this.checkVariable(parsed);
    }
    return this.withKey(id, key, () => this.put(id, parsed));
  }

  /** A provider's own variable is allowed for the provider's own server. */
  private checkVariable(backend: BackendConfig): void {
    const name = backend.api_key_env;
    if (name === undefined) return;
    const server = serverOf(backend);
    checkKeyVariable(
      name,
      server,
      usesOwnVariable(backend),
      this.keyVariablesFile
    );
  }

  /** Whether the office keeps a key for it, used or not. */
  private hasStoredKey(id: string): boolean {
    const literal = this.config.backends[id]?.api_key;
    return (
      this.secrets?.backendKey(id) !== undefined ||
      (literal !== undefined && literal !== '')
    );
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
    this.secrets?.removeBackendKey(id);
    this.notify(id);
  }

  /**
   * With a secret store, the key leaves the change: a string to store, null
   * to remove, undefined to keep. Without one, it stays in the change.
   */
  private takeKey(change: Record<string, unknown>): {
    key: string | null | undefined;
    rest: Record<string, unknown>;
  } {
    if (this.secrets === undefined || !('api_key' in change)) {
      return { key: undefined, rest: change };
    }
    const { api_key: key, ...rest } = change;
    if (key !== null && (typeof key !== 'string' || key === '')) {
      throw new ValidationError(
        'api_key',
        'must be the key, or null to remove it'
      );
    }
    return { key, rest };
  }

  /**
   * Store the key, then save the backend; if saving fails, the key it had
   * comes back. The key goes first, so a literal one is never removed from
   * backends.yaml before its replacement is kept.
   */
  private withKey<T>(
    id: string,
    key: string | null | undefined,
    save: () => T
  ): T {
    const secrets = this.secrets;
    if (key === undefined || secrets === undefined) return save();
    const before = secrets.backendKey(id);
    const set = (value: string | null | undefined) => {
      if (value === null || value === undefined) secrets.removeBackendKey(id);
      else secrets.setBackendKey(id, value);
    };
    set(key);
    try {
      return save();
    } catch (error) {
      set(before);
      throw error;
    }
  }

  private redact(id: string, backend: BackendConfig) {
    const stored = this.secrets?.backendKey(id);
    const used = stored === undefined ? withProviderVariable(backend) : backend;
    return {
      ...redactBackend(id, used, process.env, stored),
      local: isLocalServer({ type: backend.type, url: nonEmpty(backend.url) }),
    };
  }

  private put(id: string, backend: BackendConfig) {
    const next = { ...this.config, backends: { ...this.config.backends } };
    next.backends[id] = backend;
    if (this.filePath !== undefined) saveBackendsConfig(this.filePath, next);
    this.config = next;
    this.notify(id);
    return this.redact(id, backend);
  }

  private notify(id: string): void {
    this.keys.set(id, this.secrets?.backendKey(id));
    for (const listener of this.listeners) listener(id);
  }
}

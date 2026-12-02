/**
 * Hot reload of `config.yaml` and `backends.yaml`: watched, validated and
 * swapped in. An invalid file keeps the running configuration and puts a
 * notice in the user's inbox.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { loadBackendsConfig, loadGlobalConfig } from '@ai-office/core/config/loader';
import type { BackendsStore } from '@ai-office/core/config/backends';
import type { GlobalConfig } from '@ai-office/core/config';
import { canonicalJson, EventSink } from '@ai-office/core/events';
import { Logger } from '@ai-office/core/logger';
import { watchFolder } from '@ai-office/core/config/watch';
import { emitSafely } from './event-bus';

/** Settings that are only read at startup. */
export const RESTART_SETTINGS = [
  'server',
  'workspace_roots',
  'data_directory',
  'log_directory',
  'names_file',
  'embedding_model',
  'execution',
] as const satisfies readonly (keyof GlobalConfig)[];

export interface ConfigReloadDeps {
  configFile: string;
  backendsFile: string;
  /** The running config, changed in place. */
  global: GlobalConfig;
  backends: BackendsStore;
  /** Push the changed config into what copied it. */
  apply: (global: GlobalConfig) => void;
  /** A backend in the file changed. */
  backendReloaded: (id: string) => void;
  notify: (notice: {
    subject: string;
    markdown: string;
    metadata: Record<string, unknown>;
  }) => void;
  events: EventSink;
}

export class ConfigReloader {
  private watcher: { close(): Promise<void> } | undefined;
  /** What was last seen in the settings that need a restart. */
  private restartSettings: string;

  constructor(private readonly deps: ConfigReloadDeps) {
    this.restartSettings = restartSettingsOf(deps.global);
  }

  watch(): void {
    const files = new Set(
      [this.deps.configFile, this.deps.backendsFile].map(f => path.basename(f))
    );
    this.watcher ??= watchFolder(
      path.dirname(this.deps.configFile),
      name => files.has(name),
      () => this.reload()
    );
  }

  async close(): Promise<void> {
    const watcher = this.watcher;
    this.watcher = undefined;
    await watcher?.close();
  }

  /** Read both files now. */
  reload(): void {
    this.attempt(this.deps.backendsFile, () => this.reloadBackends());
    this.attempt(this.deps.configFile, () => this.reloadGlobal());
  }

  private reloadBackends(): void {
    const next = loadBackendsConfig(this.deps.backendsFile);
    const changed = this.deps.backends.replace(next);
    for (const id of changed) {
      this.reloaded('backends.yaml', id);
      this.deps.backendReloaded(id);
    }
  }

  private reloadGlobal(): void {
    const next = loadGlobalConfig(this.deps.configFile);
    const restart = restartSettingsOf(next);
    if (restart !== this.restartSettings) {
      this.restartSettings = restart;
      this.deps.notify({
        subject: 'Restart needed',
        markdown: `config.yaml changed settings that are only read at startup (${RESTART_SETTINGS.join(', ')}). Restart the office to apply them.`,
        metadata: { restartSettings: hashOf(restart) },
      });
    }
    const current = this.deps.global as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...next };
    for (const key of RESTART_SETTINGS) merged[key] = current[key];
    if (canonicalJson(merged) === canonicalJson(current)) return;
    for (const key of Object.keys(current)) {
      if (!(key in merged)) delete current[key];
    }
    Object.assign(current, merged);
    this.deps.apply(this.deps.global);
    this.reloaded('config.yaml');
  }

  private reloaded(file: string, key?: string): void {
    Logger.info(`Reloaded ${file}`, key === undefined ? {} : { key });
    emitSafely(this.deps.events, {
      type: 'config.updated',
      actor: 'system',
      data: { file, key, action: 'reload' },
    });
  }

  private attempt(file: string, reload: () => void): void {
    try {
      reload();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      Logger.warn(`Keeping the running config: ${path.basename(file)}`, {
        error: message,
      });
      this.deps.notify({
        subject: `Invalid ${path.basename(file)}`,
        markdown: `The change to \`${file}\` was not applied; the previous settings stay in force.\n\n${message}`,
        metadata: { configFile: file, hash: hashOf(readOr(file, message)) },
      });
    }
  }
}

function restartSettingsOf(global: GlobalConfig): string {
  return canonicalJson(RESTART_SETTINGS.map(key => global[key] ?? null));
}

function readOr(file: string, fallback: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
}

function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

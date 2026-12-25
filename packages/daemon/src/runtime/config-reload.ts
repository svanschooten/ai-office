/**
 * Hot reload of `config.yaml` and `backends.yaml`: watched, validated and
 * swapped in. An invalid file keeps the running configuration and puts a
 * notice in the user's inbox. Clients change `config.yaml` through `update`,
 * which writes the file and applies it the same way (ADR-027).
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { fenced } from '@ai-office/core/checks';
import {
  loadBackendsConfig,
  loadGlobalConfig,
} from '@ai-office/core/config/loader';
import { checkSearchKeyVariable } from '@ai-office/core/config/key-variables';
import type { BackendsStore } from '@ai-office/core/config/backends';
import type { GlobalConfig } from '@ai-office/core/config';
import { GlobalConfigSchema } from '@ai-office/core/config/schemas';
import {
  FILE_ONLY_SETTINGS,
  fileOnlyChanges,
  isClientEmbeddingModel,
  redactSettings,
  unknownSettings,
  withoutHidden,
} from '@ai-office/core/config/settings';
import {
  documentData,
  mergeIntoDocument,
  parseYamlDocument,
  readYamlSource,
  writeFileAtomic,
} from '@ai-office/core/config/yaml-edit';
import { ConflictError, ValidationError } from '@ai-office/core/errors';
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

/** The settings as a client sees them. */
export interface SettingsView {
  /** As saved in the file, defaults filled in; secrets hidden. */
  settings: GlobalConfig;
  /** Saved settings that are not running yet. */
  restart: { needed: boolean; keys: string[] };
  /** Settings that apply only after a restart. */
  restartOnly: string[];
  /** Settings only the file can change. */
  fileOnly: string[];
}

export interface ConfigReloadDeps {
  configFile: string;
  backendsFile: string;
  /** The variables a client may name for a key. */
  keyVariablesFile: string;
  /** The running config, changed in place. */
  global: GlobalConfig;
  /** `config.yaml` as saved, when the office could not start with it. */
  saved?: GlobalConfig | undefined;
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
  /** `config.yaml` as last read without errors. */
  private saved: GlobalConfig;

  constructor(private readonly deps: ConfigReloadDeps) {
    this.saved = structuredClone(deps.saved ?? deps.global);
    this.restartSettings = restartSettingsOf(this.saved);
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
    this.attempt(this.deps.configFile, () => {
      if (this.reloadGlobal()) {
        this.reloaded({
          file: 'config.yaml',
          actor: 'system',
          action: 'reload',
        });
      }
    });
  }

  /** The settings as saved, and which of them wait for a restart. */
  settings(): SettingsView {
    const running = this.deps.global as Record<string, unknown>;
    const saved = this.saved as Record<string, unknown>;
    const keys = RESTART_SETTINGS.filter(
      key =>
        canonicalJson(saved[key] ?? null) !==
        canonicalJson(running[key] ?? null)
    );
    return {
      settings: redactSettings(this.saved),
      restart: { needed: keys.length > 0, keys },
      restartOnly: [...RESTART_SETTINGS],
      fileOnly: [...FILE_ONLY_SETTINGS],
    };
  }

  /**
   * Merge a change into `config.yaml` (an object merges, `null` removes a
   * key, anything else replaces it), save it and apply it. The file keeps
   * its comments. Nothing is written unless the result is valid.
   */
  update(patch: Record<string, unknown>): SettingsView {
    const [unknown] = unknownSettings(patch);
    if (unknown !== undefined) {
      throw new ValidationError(unknown, 'is not a setting');
    }
    const file = this.deps.configFile;
    const name = path.basename(file);
    const source = readYamlSource(file);
    let doc;
    try {
      doc = parseYamlDocument(source, name);
    } catch (error) {
      // The file is wrong, not the request: say what to fix
      throw new ConflictError(
        error instanceof Error ? error.message : String(error)
      );
    }
    const written = documentData(doc);
    const before = GlobalConfigSchema.safeParse(written);
    const change = withoutDefaults(
      withoutHidden(patch),
      before.success ? before.data : this.saved,
      written
    );
    mergeIntoDocument(doc, change);
    const result = GlobalConfigSchema.safeParse(documentData(doc));
    if (!result.success) {
      const [issue] = result.error.issues;
      const field = issue?.path.join('.') ?? '';
      throw new ValidationError(
        field === '' ? 'settings' : field,
        issue?.message ?? 'is not valid'
      );
    }
    // Compared with defaults filled in, so sending back an unchanged value
    // that the file leaves out is not a change
    const was = before.success ? before.data : this.saved;
    const [fileOnly] = fileOnlyChanges(was, result.data);
    if (fileOnly !== undefined) {
      throw new ValidationError(fileOnly, `can only be changed in ${name}`);
    }
    const model = result.data.embedding_model;
    // A folder the file already names may be sent back
    if (model !== was.embedding_model && !isClientEmbeddingModel(model)) {
      throw new ValidationError(
        'embedding_model',
        `must be a Hugging Face model (owner/name) or hash; set a folder in ${name}`
      );
    }
    checkSearchKeyVariable(
      was.web.search,
      result.data.web.search,
      this.deps.keyVariablesFile
    );
    const next = doc.toString();
    if (next !== source) {
      writeFileAtomic(file, next, modeOf(file));
      this.reloadGlobal();
      this.reloaded({
        file: name,
        actor: 'api',
        action: 'update',
        keys: Object.keys(change),
      });
    }
    return this.settings();
  }

  private reloadBackends(): void {
    const next = loadBackendsConfig(this.deps.backendsFile);
    const changed = this.deps.backends.replace(next);
    for (const id of changed) {
      this.reloaded({
        file: 'backends.yaml',
        actor: 'system',
        action: 'reload',
        key: id,
      });
      this.deps.backendReloaded(id);
    }
  }

  /** Take on `config.yaml` as it is now; whether the running config changed. */
  private reloadGlobal(): boolean {
    const next = loadGlobalConfig(this.deps.configFile);
    this.saved = next;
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
    if (canonicalJson(merged) === canonicalJson(current)) return false;
    for (const key of Object.keys(current)) {
      if (!(key in merged)) delete current[key];
    }
    Object.assign(current, merged);
    this.deps.apply(this.deps.global);
    return true;
  }

  /** Records which file and keys changed; never the values. */
  private reloaded(change: {
    file: string;
    actor: 'system' | 'api';
    action: 'reload' | 'update';
    key?: string;
    keys?: string[];
  }): void {
    const { file, actor, action, key, keys } = change;
    Logger.info(`${action === 'reload' ? 'Reloaded' : 'Updated'} ${file}`, {
      ...(key === undefined ? {} : { key }),
      ...(keys === undefined ? {} : { keys }),
    });
    emitSafely(this.deps.events, {
      type: 'config.updated',
      actor,
      data: {
        file,
        key,
        action,
        ...(keys === undefined ? {} : { keys }),
      },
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
        markdown: `The change to \`${file}\` was not applied; the previous settings stay in force.\n\n${fenced(message)}`,
        metadata: { configFile: file, hash: hashOf(readOr(file, message)) },
      });
    }
  }
}

function restartSettingsOf(global: GlobalConfig): string {
  return canonicalJson(RESTART_SETTINGS.map(key => global[key] ?? null));
}

/**
 * The change without the values the file leaves out and that are already in
 * effect as defaults, so sending back what `GET` showed doesn't write every
 * default into the file.
 */
function withoutDefaults(
  patch: Record<string, unknown>,
  effective: unknown,
  written: unknown
): Record<string, unknown> {
  const field = (data: unknown, key: string): unknown =>
    isPlainObject(data) ? data[key] : undefined;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    const inFile = isPlainObject(written) && key in written;
    if (isPlainObject(value)) {
      const inner = withoutDefaults(
        value,
        field(effective, key),
        field(written, key)
      );
      if (Object.keys(inner).length > 0 || Object.keys(value).length === 0) {
        result[key] = inner;
      }
    } else if (
      value === null ||
      inFile ||
      canonicalJson(value) !== canonicalJson(field(effective, key) ?? null)
    ) {
      result[key] = value;
    }
  }
  return result;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The file's permissions, kept when it is written again. */
function modeOf(file: string): number {
  try {
    return fs.statSync(file).mode & 0o777;
  } catch {
    return 0o600;
  }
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

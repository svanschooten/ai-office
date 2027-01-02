/**
 * Hot reload of `config.yaml`, `backends.yaml` and the keys of backends in
 * `secrets.yaml`: watched, validated and swapped in. An invalid file keeps the running configuration and puts a
 * notice in the user's inbox. Clients change `config.yaml` through `update`,
 * which writes the file and applies it the same way (ADR-027).
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { fenced } from '@svanschooten/ai-office-core/checks';
import {
  loadBackendsConfig,
  loadGlobalConfig,
} from '@svanschooten/ai-office-core/config/loader';
import { checkSearchKeyVariable } from '@svanschooten/ai-office-core/config/key-variables';
import type { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import type { SecretStore } from '@svanschooten/ai-office-core/config/secret-store';
import type { GlobalConfig } from '@svanschooten/ai-office-core/config';
import { GlobalConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import {
  FILE_ONLY_SETTINGS,
  fileOnlyChanges,
  isClientEmbeddingModel,
  redactSettings,
  unknownSettings,
  withoutHidden,
} from '@svanschooten/ai-office-core/config/settings';
import { unknownFieldsWarning } from '@svanschooten/ai-office-core/config/unknown-fields';
import {
  documentData,
  mergeIntoDocument,
  parseYamlDocument,
  readYamlSource,
  writeFileAtomic,
} from '@svanschooten/ai-office-core/config/yaml-edit';
import {
  ConfirmationRequiredError,
  ConflictError,
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  localModels,
  modelsFolder,
} from '@svanschooten/ai-office-core/config/local-models';
import { readNames } from '@svanschooten/ai-office-core/names';
import {
  backupRisks,
  checkFolders,
  prepareLogFolder,
  risksOf,
  type Risk,
} from './settings-guard';
import { proposeServer, type ServerSettings } from './server-trial';
import { canonicalJson, EventSink } from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { watchFolder } from '@svanschooten/ai-office-core/config/watch';
import { emitSafely } from './event-bus';
import type { UserNotice } from './user-notices';

/** Settings that are only read at startup. */
export const RESTART_SETTINGS = [
  'server',
  'workspace_roots',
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
  /** Models in the home's `models/`, to choose as `embedding_model`. */
  localModels: string[];
  /** Set while new `server` settings are on trial: until when. */
  serverTrial?: { until: string } | undefined;
}

export interface ConfigReloadDeps {
  configFile: string;
  backendsFile: string;
  /** The office's own folder. */
  home: string;
  /** The folders of all projects. */
  projectRoots: () => string[];
  /** Projects whose text may not go to any model (ADR-036). */
  restricted?: () => { name: string; rule: string }[];
  /** The file with names for workers, and what draws from it. */
  namesFile: string;
  useNames: (names: string[]) => void;
  /** The variables a client may name for a key. */
  keyVariablesFile: string;
  /** The running config, changed in place. */
  global: GlobalConfig;
  /** `config.yaml` as saved, when the office could not start with it. */
  saved?: GlobalConfig | undefined;
  /** Until when new `server` settings are on trial, if they are. */
  serverTrial?: () => string | undefined;
  /** Throws on `server` settings that can't work. */
  checkServer: (was: ServerSettings, is: ServerSettings) => void;
  /** What new `server` settings open further. */
  serverRisks: (was: ServerSettings, is: ServerSettings) => Risk[];
  backends: BackendsStore;
  secrets: Pick<SecretStore, 'filePath' | 'problem'>;
  /** Push the changed config into what copied it. */
  apply: (global: GlobalConfig) => void;
  /** A backend in the file changed. */
  backendReloaded: (id: string) => void;
  notify: (notice: UserNotice & { metadata: Record<string, unknown> }) => void;
  events: EventSink;
}

export class ConfigReloader {
  private watcher: { close(): Promise<void> } | undefined;
  /** The warning about unknown fields that was said last. */
  private unknown: string | undefined;
  /** What was last seen in the settings that need a restart. */
  private restartSettings: string;
  /** `config.yaml` as last read without errors. */
  private saved: GlobalConfig;

  constructor(private readonly deps: ConfigReloadDeps) {
    this.saved = structuredClone(deps.saved ?? deps.global);
    this.restartSettings = restartSettingsOf(this.saved);
    this.unknown = unknownFieldsWarning(deps.home);
  }

  watch(): void {
    const files = new Set(
      [
        this.deps.configFile,
        this.deps.backendsFile,
        this.deps.secrets.filePath,
      ].map(f => path.basename(f))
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

  /** Read the files now. */
  reload(): void {
    this.attempt(this.deps.secrets.filePath, () => {
      const problem = this.deps.secrets.problem();
      if (problem !== undefined) throw new Error(problem);
    });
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
    const unknown = unknownFieldsWarning(this.deps.home);
    if (unknown !== undefined && unknown !== this.unknown) Logger.warn(unknown);
    this.unknown = unknown;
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
    const until = this.deps.serverTrial?.();
    return {
      ...(until === undefined ? {} : { serverTrial: { until } }),
      settings: redactSettings(this.saved),
      restart: { needed: keys.length > 0, keys },
      restartOnly: [...RESTART_SETTINGS],
      fileOnly: [...FILE_ONLY_SETTINGS],
      localModels: localModels(this.deps.home),
    };
  }

  /** The names new workers get, in this order. */
  names(): string[] {
    return readNames(this.deps.namesFile);
  }

  /** Save the names and use them for the next workers; no restart needed. */
  setNames(names: string[]): string[] {
    const file = this.deps.namesFile;
    writeFileAtomic(file, `${names.join('\n')}\n`, modeOf(file));
    this.deps.useNames(names);
    this.reloaded({
      file: path.basename(file),
      actor: 'api',
      action: 'update',
    });
    return this.names();
  }

  /**
   * Merge a change into `config.yaml` (an object merges, `null` removes a
   * key, anything else replaces it), save it and apply it. The file keeps
   * its comments. Nothing is written unless the result is valid, and
   * `confirmed` names each setting in it that opens the office further.
   */
  update(
    patch: Record<string, unknown>,
    confirmed: readonly string[] = []
  ): SettingsView {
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
      throw new ConflictError(errorMessage(error));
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
    if (
      model !== was.embedding_model &&
      !isClientEmbeddingModel(model) &&
      !localModels(this.deps.home).includes(model)
    ) {
      throw new ValidationError(
        'embedding_model',
        `must be a Hugging Face model (owner/name), hash, or a model in ${modelsFolder(this.deps.home)}`
      );
    }
    checkSearchKeyVariable(
      was.web.search,
      result.data.web.search,
      this.deps.keyVariablesFile
    );
    checkFolders(was, result.data, {
      home: this.deps.home,
      projects: this.deps.projectRoots(),
    });
    const serverChanged =
      canonicalJson(was.server) !== canonicalJson(result.data.server);
    if (serverChanged) {
      if (this.deps.serverTrial?.() !== undefined) {
        throw new ConflictError(
          'New server settings are on trial. Keep or undo those first.'
        );
      }
      this.deps.checkServer(was.server, result.data.server);
    }
    const risks = [
      ...risksOf(was, result.data, this.deps.home),
      ...backupRisks(was, result.data, this.deps.restricted?.() ?? []),
      ...this.deps.serverRisks(was.server, result.data.server),
    ];
    if (risks.some(risk => !confirmed.includes(risk.path))) {
      throw new ConfirmationRequiredError(
        'This opens the office further. Read what it does, then confirm it.',
        risks
      );
    }
    const next = doc.toString();
    if (next !== source) {
      prepareLogFolder(was, result.data, this.deps.home);
      if (serverChanged) {
        proposeServer(this.deps.home, {
          running: this.deps.global.server,
          was: was.server,
          written: (written as Record<string, unknown> | null)?.['server'],
          next: result.data.server,
        });
      }
      writeFileAtomic(file, next, modeOf(file));
      this.reloadGlobal();
      this.reloaded({
        file: name,
        actor: 'api',
        action: 'update',
        keys: Object.keys(change),
        ...(risks.length === 0 ? {} : { confirmed: risks.map(r => r.path) }),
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
    // Missing in the file of an older office where the upgrade could not write
    // it, or that was put back: no position may move by that (ADR-040)
    const { kept_models: kept } = this.deps.global;
    if (next.kept_models === undefined && kept !== undefined) {
      next.kept_models = structuredClone(kept);
    }
    this.saved = next;
    const restart = restartSettingsOf(next);
    if (restart !== this.restartSettings) {
      this.restartSettings = restart;
      this.deps.notify({
        notify: {
          kind: 'other',
          text: 'Saved settings wait for a restart of the office',
        },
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
    confirmed?: string[];
  }): void {
    const { file, actor, action, key, keys, confirmed } = change;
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
        ...(confirmed === undefined ? {} : { confirmed }),
      },
    });
  }

  private attempt(file: string, reload: () => void): void {
    try {
      reload();
    } catch (error) {
      const message = errorMessage(error);
      Logger.warn(`Keeping the running config: ${path.basename(file)}`, {
        error: message,
      });
      this.deps.notify({
        notify: {
          kind: 'problems',
          text: `${path.basename(file)} has a mistake, so your change is not in use`,
        },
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

/**
 * The settings the office last ran with, kept so that it can start with them
 * when it can't with the ones in `config.yaml`: a port that is taken, a file
 * that doesn't load. `config.yaml` itself is left as the user saved it.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  loadOfficeConfig,
  type GlobalConfig,
  type OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { GlobalConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import { writeFileAtomic } from '@svanschooten/ai-office-core/config/yaml-edit';
import { canonicalJson } from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { RESTART_SETTINGS } from './config-reload';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** Saved settings the office could not start with. */
export interface RefusedSettings {
  /** Which ones; none when `config.yaml` as a whole doesn't load. */
  keys: string[];
  error: string;
  /** `config.yaml` as saved, when it loads. */
  saved?: GlobalConfig;
}

export const lastSettingsFile = (home: string) =>
  path.join(home, 'last-settings.json');

export function saveLastSettings(home: string, global: GlobalConfig): void {
  try {
    // As private as config.yaml, whose secrets it holds too
    writeFileAtomic(
      lastSettingsFile(home),
      `${JSON.stringify(global)}\n`,
      0o600
    );
  } catch (error) {
    Logger.warn('Could not keep the settings the office runs with', { error });
  }
}

/** Undefined when there are none, or none this version can use. */
export function readLastSettings(home: string): GlobalConfig | undefined {
  try {
    const found: unknown = JSON.parse(
      fs.readFileSync(lastSettingsFile(home), 'utf8')
    );
    return GlobalConfigSchema.parse(found);
  } catch {
    return undefined;
  }
}

/**
 * What to start with instead, now that `config.yaml` doesn't load or the
 * office doesn't start with it (`tried`). Only the settings read at startup
 * go back: the others were in use already, or can't keep it from starting.
 * Undefined when the cause isn't a setting that changed.
 */
export function previousConfig(
  home: string,
  error: unknown,
  tried?: OfficeConfig
): { config: OfficeConfig; refused: RefusedSettings } | undefined {
  const last = readLastSettings(home);
  if (last === undefined) return undefined;
  const message = errorMessage(error);
  try {
    if (tried === undefined) {
      return {
        config: loadOfficeConfig({ home, global: last }),
        refused: { keys: [], error: message },
      };
    }
    const saved = structuredClone(tried.global);
    const keys = RESTART_SETTINGS.filter(
      key =>
        canonicalJson(saved[key] ?? null) !== canonicalJson(last[key] ?? null)
    );
    if (keys.length === 0) return undefined;
    const global: Record<string, unknown> = structuredClone(saved);
    for (const key of keys) {
      if (last[key] === undefined) delete global[key];
      else global[key] = last[key];
    }
    return {
      config: loadOfficeConfig({ home, global: global as GlobalConfig }),
      refused: { keys, error: message, saved },
    };
  } catch (cause) {
    // Another file is wrong too: the first error is the one to tell
    Logger.warn('The previous settings do not load either', { error: cause });
    return undefined;
  }
}

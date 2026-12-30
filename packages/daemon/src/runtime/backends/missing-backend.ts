/**
 * The message shown when a setting in the office's files names a backend that
 * isn't in backends.yaml. One place, so every start-time setting says the same:
 * what is missing, where it is named, what there is, and what to do.
 */
import * as path from 'path';
import type { OfficeConfig } from '@svanschooten/ai-office-core/config';
import { Logger } from '@svanschooten/ai-office-core/logger';

/** Where a missing backend is named: `default_backend` in `config.yaml`. */
export interface BackendNamedBy {
  /** The setting, as the user sees it in the file. */
  setting: string;
  /** The file, by its name in the office's config folder. */
  file: string;
}

/** What to name it as in the message: `backends.yaml` holds the others. */
function configured(ids: readonly string[]): string {
  if (ids.length === 0) return 'No backends are set up yet.';
  const names = ids.map(id => `\`${id}\``).join(', ');
  return ids.length === 1
    ? `The only backend set up is ${names}.`
    : `The backends set up are ${names}.`;
}

/** The places to change, read as one list: `default_backend in config.yaml, backend in ceo.yaml`. */
function places(named: readonly BackendNamedBy[]): string {
  const items = named.map(n => `${n.setting} in ${n.file}`);
  if (items.length <= 1) return items[0] ?? 'a setting in a config file';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * Every start-time setting that names backend `id`: the office's settings in
 * `config.yaml`, the CEO's, and the positions that default to it.
 */
export function namedBySettings(
  config: OfficeConfig,
  id: string
): BackendNamedBy[] {
  const { global } = config;
  const found: BackendNamedBy[] = [];
  const inConfig = (setting: string, named: string | undefined) => {
    if (named === id) found.push({ setting, file: 'config.yaml' });
  };
  inConfig('default_backend', global.default_backend);
  inConfig('context.summary_backend', global.context?.summary_backend);
  inConfig('lessons.backend', global.lessons?.backend);
  inConfig('memory.backend', global.memory?.backend);
  if (config.ceo.backend === id) {
    found.push({ setting: 'backend', file: 'ceo.yaml' });
  }
  // The bundled positions all say the same, so they read better as a count
  const files = new Set<string>();
  for (const template of config.positions.templates()) {
    if (template.config.default_backend !== id) continue;
    files.add(path.basename(template.file) || `${template.config.id}.yaml`);
  }
  const [only, ...rest] = Array.from(files);
  if (only !== undefined) {
    found.push({
      setting: 'default_backend',
      file: rest.length === 0 ? only : `${files.size} position files`,
    });
  }
  return found;
}

/**
 * A plain message for a backend that is missing, for the user to act on.
 * `stops` decides the first line: an error that keeps the office from
 * starting, or a warning for a setting that only fails when it is used.
 */
export function missingBackendMessage(
  id: string,
  namedBy: readonly BackendNamedBy[],
  ids: readonly string[],
  stops: boolean
): string {
  const first = stops
    ? `The office can't start: the backend \`${id}\` isn't set up.`
    : `The backend \`${id}\` isn't set up, so this setting doesn't work yet.`;
  const fallback = { setting: 'a setting', file: 'a config file' };
  const named = namedBy.length === 0 ? [fallback] : namedBy;
  const where = named.map(n => `${n.setting} in ${n.file} names it.`).join(' ');
  const what = configured(ids);
  // Name every place to change: fixing only the first leaves the rest naming the missing one
  const every = places(named);
  const fix =
    ids.length === 0
      ? `To fix it, add a backend with \`ai-office backend add\`, then set ${every} to its name.`
      : `To fix it, point ${every} at another backend, or add \`${id}\` again with \`ai-office backend add ${id} --type <type>\`.`;
  return [first, where, what, fix].join('\n');
}

/**
 * Before the office starts: a backend that the CEO's or another setting names
 * but backends.yaml doesn't have. The CEO's stops the start, as it always did;
 * the others only warn, as they only fail when something uses them.
 */
export function reportMissingStartBackends(config: OfficeConfig): void {
  const ids = config.backends.ids();
  const { global } = config;
  const named = new Set<string>();
  for (const id of [
    global.default_backend,
    global.context?.summary_backend,
    global.lessons?.backend,
    global.memory?.backend,
    ...config.positions.templates().map(t => t.config.default_backend),
    config.ceo.backend,
  ]) {
    if (id !== undefined) named.add(id);
  }
  for (const id of named) {
    if (ids.includes(id)) continue;
    const entries = namedBySettings(config, id);
    if (id === config.ceo.backend) {
      throw new Error(missingBackendMessage(id, entries, ids, true));
    }
    Logger.warn(missingBackendMessage(id, entries, ids, false));
  }
}

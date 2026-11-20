/**
 * Office configuration: resolved once at startup from one home folder.
 */
import * as path from 'path';
import { z } from 'zod';
import {
  CEOPositionSchema,
  GlobalConfigSchema,
  ServerConfigSchema,
} from './schemas';
import { loadBackendsConfig, loadCEOConfig, loadGlobalConfig } from './loader';
import {
  getAIOfficeHome,
  getConfigDir,
  getLogsDir,
  getPositionsDir,
  resolvePath,
} from '../core/paths';
import { ConfigurationError } from '../core/errors';
import { BackendsStore } from './backends';
import { ensureHome } from './defaults';
import { loadPositions, PositionCatalog } from './positions';

export type GlobalConfig = z.infer<typeof GlobalConfigSchema>;
export type CEOConfig = z.infer<typeof CEOPositionSchema>;

export interface OfficePaths {
  home: string;
  configDir: string;
  positionsDir: string;
  logsDir: string;
  dataDir: string;
  configFile: string;
  backendsFile: string;
  namesFile: string;
  pidFile: string;
  officeDb: string;
  /** Pre-021 stores, imported once into office.db. */
  legacyCeoDb: string;
  legacyWorkersDir: string;
}

export interface ServerSettings {
  port: number;
  host: string;
  allowedHosts: string[];
  /** Folders a project's root must be in; undefined means the user's home. */
  workspaceRoots: string[] | undefined;
}

export interface OfficeConfig {
  paths: OfficePaths;
  global: GlobalConfig;
  backends: BackendsStore;
  ceo: CEOConfig;
  positions: PositionCatalog;
  server: ServerSettings;
}

export interface LoadOptions {
  /** The home folder; defaults to `AI_OFFICE_HOME` or `~/.ai-office`. */
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** Copy the bundled defaults into a new home folder (default true). */
  initialize?: boolean;
}

/** The paths of an office home folder. */
export function officePaths(home: string, global?: GlobalConfig): OfficePaths {
  const configDir = getConfigDir(home);
  const dataDir = resolvePath(global?.data_directory ?? home, home);
  return {
    home,
    configDir,
    positionsDir: getPositionsDir(home),
    logsDir: getLogsDir(home),
    dataDir,
    configFile: path.join(configDir, 'config.yaml'),
    backendsFile: path.join(configDir, 'backends.yaml'),
    namesFile: resolvePath(
      global?.names_file ?? path.join(configDir, 'names.txt'),
      home
    ),
    pidFile: path.join(home, 'daemon.pid'),
    officeDb: path.join(home, 'office.db'),
    legacyCeoDb: path.join(home, 'ceo.db'),
    legacyWorkersDir: path.join(dataDir, 'workers'),
  };
}

function parsePort(value: string | undefined): number {
  if (value === undefined || value === '') return 5300;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigurationError(`Invalid AI_OFFICE_PORT: ${value}`);
  }
  return port;
}

/**
 * Load and validate the whole office configuration: `config.yaml`,
 * `backends.yaml`, `ceo.yaml` and the position templates.
 */
export function loadOfficeConfig(options: LoadOptions = {}): OfficeConfig {
  const env = options.env ?? process.env;
  const home = options.home ?? getAIOfficeHome(env);
  if (options.initialize !== false) ensureHome(home);

  const base = officePaths(home);
  const global = loadGlobalConfig(base.configFile);
  const paths = officePaths(home, global);
  const server = global.server ?? ServerConfigSchema.parse({});

  return {
    paths,
    global,
    backends: new BackendsStore(
      loadBackendsConfig(paths.backendsFile),
      paths.backendsFile
    ),
    ceo: loadCEOConfig(path.join(paths.positionsDir, 'ceo.yaml')),
    positions: loadPositions(paths.positionsDir),
    server: {
      port: parsePort(env.AI_OFFICE_PORT),
      host: server.host,
      allowedHosts: server.allowed_hosts,
      workspaceRoots: global.workspace_roots?.map(p => resolvePath(p, home)),
    },
  };
}

export { BackendsStore } from './backends';
export type { BackendConfig, BackendsConfig } from './backends';
export {
  loadPositions,
  StaticPositionCatalog,
  type PositionCatalog,
  type PositionConfig,
} from './positions';
export { ensureHome, packageRoot } from './defaults';

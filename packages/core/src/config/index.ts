/**
 * Office configuration: resolved once at startup from one home folder.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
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
} from '../paths';
import { ConfigurationError } from '../errors';
import { BackendsStore } from './backends';
import { ensureHome, packageRoot } from './defaults';
import { TemplateRegistry } from './template-registry';
import { MessageTemplates } from './message-templates';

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
  /** The Unix socket to also listen on, if any. */
  socketPath?: string | undefined;
  /** The certificate to serve HTTPS with, if any. */
  tls?: 'self-signed' | { cert: string; key: string } | undefined;
  /** Addresses of the proxy that terminates TLS; empty without one. */
  trustedProxy: string[];
  /**
   * Addresses whose `X-Forwarded-For` names the client: the trusted proxy,
   * else this machine (a local web server), unless `trusted_proxy: false`.
   */
  forwardedBy: string[];
  corsOrigins: string[];
  rateLimitPerMinute: number;
  requestTimeoutMs: number;
}

export interface OfficeConfig {
  paths: OfficePaths;
  global: GlobalConfig;
  backends: BackendsStore;
  ceo: CEOConfig;
  positions: TemplateRegistry;
  messages: MessageTemplates;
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
    logsDir:
      global?.log_directory === undefined
        ? getLogsDir(home)
        : resolvePath(global.log_directory, home),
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

function parsePort(value: string | undefined, configured = 5300): number {
  if (value === undefined || value === '') return configured;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigurationError(`Invalid AI_OFFICE_PORT: ${value}`);
  }
  return port;
}

function proxies(value: boolean | string | string[] | undefined): string[] {
  if (value === undefined || value === false) return [];
  if (value === true) return ['loopback'];
  return typeof value === 'string' ? [value] : value;
}

/** The user's `ceo.yaml`, else the bundled one. */
function ceoFile(paths: OfficePaths): string {
  const own = path.join(paths.positionsDir, 'ceo.yaml');
  return fs.existsSync(own)
    ? own
    : path.join(packageRoot(), 'positions', 'ceo.yaml');
}

/**
 * Point the CEO at another backend and model in the user's `ceo.yaml`,
 * copied from the bundled one the first time. The file keeps its comments.
 * Returns the CEO's config as written.
 */
export function saveCEOModel(
  paths: OfficePaths,
  change: { backend: string; model: string }
): CEOConfig {
  const doc = yaml.parseDocument(fs.readFileSync(ceoFile(paths), 'utf8'));
  doc.set('backend', change.backend);
  doc.set('model', change.model);
  const result = CEOPositionSchema.safeParse(doc.toJS());
  if (!result.success) {
    throw new ConfigurationError(
      `ceo.yaml would not be valid: ${result.error.issues.map(i => i.message).join('; ')}`
    );
  }
  const own = path.join(paths.positionsDir, 'ceo.yaml');
  fs.mkdirSync(paths.positionsDir, { recursive: true });
  // A name of its own, so two saves at once don't write the same file
  const tmp = path.join(
    paths.positionsDir,
    `.ceo.yaml.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
  );
  try {
    fs.writeFileSync(tmp, doc.toString(), { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmp, own);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
  return result.data;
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
    ceo: loadCEOConfig(ceoFile(paths)),
    positions: new TemplateRegistry({
      builtin: path.join(packageRoot(), 'positions'),
      user: paths.positionsDir,
    }),
    messages: new MessageTemplates(path.join(home, 'templates', 'messages')),
    server: {
      port: parsePort(env.AI_OFFICE_PORT, server.port),
      host: server.host,
      allowedHosts: server.allowed_hosts,
      workspaceRoots: global.workspace_roots?.map(p => resolvePath(p, home)),
      socketPath:
        server.socket === true
          ? path.join(home, 'office.sock')
          : typeof server.socket === 'string'
            ? resolvePath(server.socket, home)
            : undefined,
      tls:
        server.tls === undefined || server.tls === 'self-signed'
          ? server.tls
          : {
              cert: resolvePath(server.tls.cert, home),
              key: resolvePath(server.tls.key, home),
            },
      trustedProxy: proxies(server.trusted_proxy),
      forwardedBy:
        server.trusted_proxy === undefined
          ? ['loopback']
          : proxies(server.trusted_proxy),
      corsOrigins: server.cors_origins.map(o => new URL(o).origin),
      rateLimitPerMinute: server.rate_limit_per_minute,
      requestTimeoutMs: server.request_timeout_seconds * 1000,
    },
  };
}

export { BackendsStore } from './backends';
export type { BackendConfig, BackendsConfig } from './backends';
export {
  StaticPositionCatalog,
  type PositionCatalog,
  type PositionConfig,
  type Template,
  type TemplateLevel,
} from './positions';
export { TemplateRegistry } from './template-registry';
export { ensureHome, packageRoot } from './defaults';

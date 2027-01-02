/**
 * Office configuration: resolved once at startup from one home folder.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { writeFileAtomic } from './yaml-edit';
import { z } from 'zod';
import {
  CEOPositionSchema,
  GlobalConfigSchema,
  ServerConfigSchema,
} from './schemas';
import { loadBackendsConfig, loadCEOConfig, loadGlobalConfig } from './loader';
import { keepModels } from './upgrade';
import {
  getAIOfficeHome,
  getConfigDir,
  getLogsDir,
  getPlaybooksDir,
  getPositionsDir,
  resolvePath,
} from '../paths';
import { ConfigurationError } from '../errors';
import { BackendsStore } from './backends';
import { SecretStore } from './secret-store';
import { ensureHome, packageRoot } from './defaults';
import { TemplateRegistry } from './template-registry';
import { PlaybookRegistry } from './playbooks';
import { MessageTemplates } from './message-templates';

export type GlobalConfig = z.infer<typeof GlobalConfigSchema>;
export type CEOConfig = z.infer<typeof CEOPositionSchema>;

export interface OfficePaths {
  home: string;
  configDir: string;
  positionsDir: string;
  playbooksDir: string;
  logsDir: string;
  configFile: string;
  backendsFile: string;
  /** Keys kept for the user, 0600; never shown through the API. */
  secretsFile: string;
  namesFile: string;
  /** The variables a client may name for a key; no API writes it. */
  keyVariablesFile: string;
  pidFile: string;
  /** Held by the daemon that runs on this home folder. */
  lockFile: string;
  officeDb: string;
  /** The database of 0.1.0, which only 0.2 can import. */
  oldDb: string;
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
  /** The keys in `secrets.yaml`; those of backends come with `backends`. */
  secrets: SecretStore;
  ceo: CEOConfig;
  positions: TemplateRegistry;
  /** Playbooks (ADR-023): the package's, the user's and each project's. */
  playbooks: PlaybookRegistry;
  messages: MessageTemplates;
  server: ServerSettings;
}

export interface LoadOptions {
  /** Use these settings and leave `config.yaml` unread. */
  global?: GlobalConfig;
  /** The home folder; defaults to `AI_OFFICE_HOME` or `~/.ai-office`. */
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** Copy the bundled defaults into a new home folder (default true). */
  initialize?: boolean;
}

/** The paths of an office home folder. */
export function officePaths(home: string, global?: GlobalConfig): OfficePaths {
  const configDir = getConfigDir(home);
  return {
    home,
    configDir,
    positionsDir: getPositionsDir(home),
    playbooksDir: getPlaybooksDir(home),
    logsDir:
      global?.log_directory === undefined
        ? getLogsDir(home)
        : resolvePath(global.log_directory, home),
    configFile: path.join(configDir, 'config.yaml'),
    backendsFile: path.join(configDir, 'backends.yaml'),
    secretsFile: path.join(configDir, 'secrets.yaml'),
    namesFile: resolvePath(
      global?.names_file ?? path.join(configDir, 'names.txt'),
      home
    ),
    keyVariablesFile: path.join(configDir, 'api-key-variables.txt'),
    pidFile: path.join(home, 'daemon.pid'),
    lockFile: path.join(home, 'daemon.lock'),
    officeDb: path.join(home, 'office.db'),
    oldDb: path.join(home, 'ceo.db'),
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
export function ceoFile(paths: OfficePaths): string {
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
  writeFileAtomic(own, doc.toString(), 0o644);
  return result.data;
}

/** `server` of `config.yaml` as the daemon uses it: with `env`, and full paths. */
export function serverSettings(
  global: GlobalConfig,
  home: string,
  env: NodeJS.ProcessEnv = process.env
): ServerSettings {
  const server = global.server ?? ServerConfigSchema.parse({});
  return {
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
  };
}

/** With the model an older office gave a CEO that names none (ADR-040). */
function loadCEO(paths: OfficePaths, global: GlobalConfig): CEOConfig {
  const ceo = loadCEOConfig(ceoFile(paths));
  return ceo.backend === '' && global.kept_models?.ceo !== undefined
    ? { ...ceo, ...global.kept_models.ceo }
    : ceo;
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
  const global = options.global ?? loadGlobalConfig(base.configFile);
  const paths = officePaths(home, global);
  keepModels(
    global,
    paths,
    options.global === undefined && options.initialize !== false
  );

  const secrets = new SecretStore(paths.secretsFile);

  return {
    paths,
    global,
    secrets,
    backends: new BackendsStore(
      loadBackendsConfig(paths.backendsFile),
      paths.backendsFile,
      secrets,
      paths.keyVariablesFile
    ),
    ceo: loadCEO(paths, global),
    positions: new TemplateRegistry(
      {
        builtin: path.join(packageRoot(), 'positions'),
        user: paths.positionsDir,
      },
      () => global.kept_models?.positions
    ),
    playbooks: new PlaybookRegistry({
      builtin: path.join(packageRoot(), 'playbooks'),
      user: paths.playbooksDir,
    }),
    messages: new MessageTemplates(path.join(home, 'templates', 'messages')),
    server: serverSettings(global, home, env),
  };
}

export { BackendsStore } from './backends';
export type { BackendConfig, BackendsConfig } from './backends';
export {
  StaticPositionCatalog,
  templateVersion,
  type PositionCatalog,
  type PositionConfig,
  type Template,
} from './positions';
export { TemplateRegistry } from './template-registry';
export { PlaybookRegistry, type Playbook } from './playbooks';
export { ensureHome, packageRoot } from './defaults';
export {
  NO_MODEL,
  chooseModel,
  positionChoice,
  staysLocal,
  type ModelChoice,
  type ModelRef,
} from './model-choice';
export { MODEL_BEFORE_0_9 } from './upgrade';

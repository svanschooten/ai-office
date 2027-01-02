/**
 * The checks behind `ai-office doctor`. The configuration is read from disk
 * each time, so that a change the running daemon refused shows, and a daemon
 * that can't start can still be examined.
 */
import {
  chooseModel,
  positionChoice,
  type ModelChoice,
  type ModelRef,
} from '@svanschooten/ai-office-core/config/model-choice';
import type { OpenNetwork } from '@svanschooten/ai-office-core/config/positions';
import {
  findSearchKey,
  SEARCH_SERVICES,
} from '@svanschooten/ai-office-core/config/web-search';
import { X509Certificate } from 'crypto';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { dataFolderClash, isLoopbackAddress } from './api/guards';
import { selfSignedFiles } from './api/tls';
import { Backups } from './runtime/backup/backups';
import { officeId } from './runtime/execution/office-id';
import { TokenService } from './api/auth/tokens';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { lastSettingsFile } from './runtime/last-settings';
import { credentialsFile } from '@svanschooten/ai-office-core/credentials';
import { unknownFieldsWarning } from '@svanschooten/ai-office-core/config/unknown-fields';
import { missingPlaybooks } from '@svanschooten/ai-office-core/config/playbooks';
import { loadProjectChecks } from '@svanschooten/ai-office-core/config/checks';
import { getConfigDir } from '@svanschooten/ai-office-core/paths';
import type { Check } from '@svanschooten/ai-office-core/diagnosis';
import { ACTIVE_PROJECT_STATES } from '@svanschooten/ai-office-core/lifecycle';
import type { Project } from '@svanschooten/ai-office-core/types';
import { checkStandingStill } from './standing-still';
import { BackendService } from './runtime/backends/backend-service';
import { namedBy } from './runtime/backends/missing-backend';
import { ExecutionService } from './runtime/execution/service';
import type { ExecutionStatus } from './runtime/execution/service';
import {
  CASE_INSENSITIVE_RISK,
  isCaseInsensitive,
} from './runtime/folder-case';
import { networkUsers } from './runtime/network-users';
import { MIGRATIONS } from './store/migrations';
import { Database } from './store/database';
import { cannotImport, OfficeDatabase } from './store/office-database';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

export interface DiagnoseOptions {
  home: string;
  env?: NodeJS.ProcessEnv | undefined;
  /** The running office's; made from the configuration without them. */
  execution?: { getExecutionStatus(): Promise<ExecutionStatus> } | undefined;
  database?: OfficeDatabase | undefined;
}

const ok = (name: string, text: string): Check => ({
  name,
  status: 'ok',
  message: text,
});
const warn = (name: string, text: string): Check => ({
  name,
  status: 'warn',
  message: text,
});
const fail = (name: string, text: string): Check => ({
  name,
  status: 'fail',
  message: text,
});

/** What names a model of its own: positions, and the settings that do. */
function modelChoices(
  config: OfficeConfig
): { what: string; chosen: ModelChoice }[] {
  const { global } = config;
  return [
    ...config.positions.list().map(position => ({
      what: `position ${position.id}`,
      chosen: positionChoice(position),
    })),
    {
      what: 'summaries',
      chosen: {
        backend: global.context.summary_backend,
        model: global.context.summary_model,
      },
    },
    { what: 'lessons', chosen: global.lessons },
    { what: 'memory', chosen: global.memory },
  ];
}

/** The models the configuration asks each backend for. */
function modelsInUse(config: OfficeConfig): Map<string, Set<string>> {
  const used = new Map<string, Set<string>>();
  const add = ({ backend, model }: ModelRef) => {
    if (backend === '' || model === '') return;
    used.set(backend, (used.get(backend) ?? new Set()).add(model));
  };
  const { ceo, global } = config;
  add(ceo);
  const asBefore = global.kept_models?.positions !== undefined;
  for (const { chosen } of modelChoices(config)) {
    try {
      add(chooseModel(ceo, [chosen], { asBefore }));
    } catch {
      // Half a choice: `checkModels` says so
    }
  }
  return used;
}

/** Whether there is a model at all, and what doesn't follow the CEO's. */
function checkModels(config: OfficeConfig): Check[] {
  const { ceo, global } = config;
  const checks: Check[] = [];
  if (ceo.backend === '' && config.backends.ids().length > 0) {
    checks.push(
      warn(
        'ceo',
        'No model yet, so nobody can work: ai-office ceo update --backend <backend> --model <model>'
      )
    );
  }
  const kept = global.kept_models?.positions;
  const filled = config.positions.templates().filter(t => t.kept);
  if (kept !== undefined && filled.length > 0) {
    checks.push(
      ok(
        'positions',
        `${filled.length} of the shipped ones run ${kept.model} on ${kept.backend}, kept from before 0.9.0 (${filled.map(t => t.config.id).join(', ')}). To have them follow the CEO: ai-office position follow-ceo`
      )
    );
  }
  for (const { what, chosen } of modelChoices(config)) {
    try {
      chooseModel(ceo, [chosen], {
        asBefore: global.kept_models?.positions !== undefined,
      });
    } catch (error) {
      checks.push(warn(what, errorMessage(error)));
    }
  }
  return checks;
}

/** Ollama lists `llama3` as `llama3:latest`. */
const offers = (listed: ReadonlySet<string>, model: string) =>
  listed.has(model) || listed.has(`${model}:latest`);

async function checkBackend(
  service: BackendService,
  id: string,
  models: ReadonlySet<string>
): Promise<Check> {
  const name = `backend ${id}`;
  let listed: Set<string>;
  try {
    listed = new Set((await service.listModels(id)).map(m => m.id));
    await service.checkKey(id);
  } catch (error) {
    return fail(name, `Does not answer: ${errorMessage(error)}`);
  }
  const missing = Array.from(models).filter(m => !offers(listed, m));
  return missing.length > 0
    ? warn(name, `Answers, but does not offer: ${missing.join(', ')}`)
    : ok(name, `Answers with ${listed.size} models`);
}

/** Save points (ADR-029) are made by the git of this machine. */
async function checkSavePoints(): Promise<Check> {
  const name = 'save points';
  try {
    const { stdout } = await promisify(execFile)('git', ['--version'], {
      timeout: 5000,
    });
    return ok(name, `Made with ${stdout.trim()}`);
  } catch {
    return warn(
      name,
      "git isn't found, so there is nothing to compare a project's files with or to go back to. Install it, then restart the office"
    );
  }
}

const DAY_MS = 24 * 60 * 60_000;

/** Off is the user's choice, so no warning. */
async function checkBackups(
  config: OfficeConfig,
  database: OfficeDatabase
): Promise<Check> {
  const name = 'backups';
  const { backups } = config.global;
  if (backups.folder === undefined) {
    return ok(name, 'Off. Turn them on with: ai-office backup folder <folder>');
  }
  try {
    const { items } = await new Backups({
      paths: config.paths,
      settings: () => backups,
      office: async () =>
        // The doctor changes nothing, and an office without an id has none
        (await database.state.get('office-id')) === undefined
          ? ''
          : officeId(database.state, config.paths.home),
      // Only looked at here: making one asks this
      projects: () => [],
      keys: () => [],
    }).list();
    const newest = items.find(item => item.own);
    if (newest === undefined) {
      return warn(
        name,
        `None yet in ${backups.folder}. Make one with: ai-office backup make`
      );
    }
    const days = Math.floor((Date.now() - Date.parse(newest.madeAt)) / DAY_MS);
    return days >= 2
      ? warn(
          name,
          `The last one in ${backups.folder} is ${days} days old. Make one to see what is wrong: ai-office backup make`
        )
      : ok(
          name,
          `The last one was made on ${newest.madeAt.slice(0, 16).replace('T', ' at ')} UTC, in ${backups.folder}`
        );
  } catch (error) {
    return warn(name, errorMessage(error));
  }
}

async function checkBackends(config: OfficeConfig): Promise<Check[]> {
  const service = new BackendService(config.backends);
  const ids = service.listBackends();
  if (ids.length === 0) {
    return [
      fail(
        'backends',
        'None connected yet: ai-office backend connect <provider> --ceo'
      ),
    ];
  }
  const used = modelsInUse(config);
  const unknown = Array.from(used.keys()).filter(id => !ids.includes(id));
  const checks = await Promise.all(
    ids.map(id => checkBackend(service, id, used.get(id) ?? new Set()))
  );
  const keys = config.backends
    .listRedacted()
    .filter(b => b.literal_api_key_stored)
    .map(b =>
      warn(
        `api key ${b.id}`,
        b.api_key_source === 'literal'
          ? `Stored in plain text in backends.yaml; move it to secrets.yaml, which only you can read: ai-office backend update ${b.id} --api-key -`
          : `An unused plain-text key is still in backends.yaml; delete the api_key line of ${b.id} there`
      )
    );
  return [
    ...checks,
    ...keys,
    ...unknown.map(id =>
      warn(
        `backend ${id}`,
        `Not set up, but named by ${namedBy(config, id).join(', ')}`
      )
    ),
  ];
}

/** Whether `web_search` can work. Not tried: a search costs the user one. */
function checkWebSearch(config: OfficeConfig): Check {
  const name = 'web search';
  const settings = config.global.web.search;
  if (settings.service === undefined) {
    return warn(
      name,
      'Not set up, so web_search finds nothing: ai-office web-search connect tavily --api-key -'
    );
  }
  const service = SEARCH_SERVICES[settings.service];
  const key = findSearchKey(settings, id => config.secrets.searchKey(id));
  if (key === undefined) {
    return warn(
      name,
      `No key for ${service.name}, so web_search finds nothing: ai-office web-search connect ${service.id} --api-key -`
    );
  }
  return ok(
    name,
    `${service.name}, with the key from ${key.env ?? 'secrets.yaml'} (not tried)`
  );
}

async function checkExecution(
  config: OfficeConfig,
  running: DiagnoseOptions['execution']
): Promise<Check> {
  const name = 'execution runner';
  const status = await (running === undefined
    ? new ExecutionService(config.global.execution).status()
    : running.getExecutionStatus());
  if (!status.available) {
    return warn(
      name,
      `${status.reason ?? 'No runner available'}: execute_code, execute_command and take_screenshot are unavailable to workers`
    );
  }
  const runner = `${status.runner ?? ''} ${status.version ?? ''}`.trim();
  return status.reason === undefined
    ? ok(name, runner)
    : warn(name, `${runner}: ${status.reason}`);
}

const EXPIRY_WARNING_DAYS = 30;

function checkCertificate(file: string): Check {
  const name = 'certificate';
  try {
    const expires = Date.parse(
      new X509Certificate(fs.readFileSync(file)).validTo
    );
    const days = Math.floor((expires - Date.now()) / 86_400_000);
    if (days < 0) return fail(name, `${file} has expired`);
    return days < EXPIRY_WARNING_DAYS
      ? warn(name, `${file} expires in ${days} days`)
      : ok(name, `Valid for ${days} days`);
  } catch (error) {
    return fail(name, `Can't read ${file}: ${errorMessage(error)}`);
  }
}

/** Who can reach the daemon, and whether that is safe. */
async function checkNetwork(
  { server, paths }: OfficeConfig,
  database: OfficeDatabase | undefined
): Promise<Check[]> {
  const name = 'network';
  const { host, tls, trustedProxy } = server;
  const checks: Check[] = [];
  if (tls !== undefined) {
    const cert =
      tls === 'self-signed' ? selfSignedFiles(paths.home).cert : tls.cert;
    // A self-signed one is made at the first start
    if (tls !== 'self-signed' || fs.existsSync(cert)) {
      checks.push(checkCertificate(cert));
    }
  }
  if (isLoopbackAddress(host)) {
    return [ok(name, `Listens on ${host}: this machine only`), ...checks];
  }
  if (tls === undefined && trustedProxy.length === 0) {
    return [
      fail(
        name,
        `server.host is ${host} without server.tls or server.trusted_proxy: the daemon will not start`
      ),
      ...checks,
    ];
  }
  const tokens =
    database === undefined ? undefined : new TokenService(database.apiTokens);
  if ((await tokens?.hasClientToken().catch(() => undefined)) === false) {
    return [
      fail(
        name,
        `Listens on ${host} but has no token for other machines: ai-office token create --name <device> --scopes read,interact,approve`
      ),
      ...checks,
    ];
  }
  return [
    tls === undefined
      ? warn(
          name,
          `Listens on ${host}; plain HTTP between the proxy and the daemon: keep that network trusted`
        )
      : ok(name, `Listens on ${host} with TLS`),
    ...checks,
  ];
}

/** Files with secrets in them, which only their owner may read. */
function checkPermissions(
  home: string,
  config: OfficeConfig | undefined,
  /** secrets.yaml, if others could read it before reading it closed it. */
  wasOpen: string | undefined
): Check[] {
  const files = [
    credentialsFile(home),
    lastSettingsFile(home),
    selfSignedFiles(home).key,
    path.join(home, 'cli.yaml'),
  ];
  if (config !== undefined) {
    const literal = config.backends
      .listRedacted()
      .some(b => b.literal_api_key_stored);
    if (literal) files.push(config.paths.backendsFile);
    files.push(config.paths.secretsFile);
    const { tls } = config.server;
    if (tls !== undefined && tls !== 'self-signed') files.push(tls.key);
  }
  const open = files.flatMap(file => {
    const mode = fs.statSync(file, { throwIfNoEntry: false })?.mode;
    return mode === undefined || (mode & 0o077) === 0
      ? []
      : [
          fail(
            'permissions',
            `${file} can be read by others: chmod 600 ${file}`
          ),
        ];
  });
  if (wasOpen !== undefined) {
    open.push(
      fail(
        'permissions',
        `${wasOpen} could be read by others; it is 0600 now, but anyone who read it has the keys in it: replace them`
      )
    );
  }
  return open.length > 0
    ? open
    : [ok('permissions', 'Secrets are readable by you only')];
}

const GIB = 1024 ** 3;

export function checkDisk(free: number): Check {
  const name = 'disk space';
  const text = `${(free / GIB).toFixed(1)} GB free`;
  if (free < 0.2 * GIB) return fail(name, text);
  return free < GIB ? warn(name, text) : ok(name, text);
}

function freeSpace(home: string): Check {
  try {
    const { bavail, bsize } = fs.statfsSync(home);
    return checkDisk(bavail * bsize);
  } catch (error) {
    return warn('disk space', `Unknown: ${errorMessage(error)}`);
  }
}

async function checkMigrations(
  database: OfficeDatabase | undefined,
  oldDb: string
): Promise<Check> {
  const name = 'database';
  // Without an office.db in use, the daemon doesn't start next to this file
  const old = fs.existsSync(oldDb) ? oldDb : undefined;
  if (database === undefined) {
    return old === undefined
      ? ok(name, 'Created at the first start')
      : fail(name, cannotImport(old));
  }
  const latest = MIGRATIONS.at(-1)!.version;
  try {
    const version = await database.db.version();
    if (version === 0 && old !== undefined) {
      return fail(name, cannotImport(old));
    }
    if (version > latest) {
      return fail(
        name,
        `Schema version ${version} is newer than this build supports (${latest})`
      );
    }
    return version < latest
      ? warn(
          name,
          `${latest - version} migrations pending; applied at the next start`
        )
      : ok(name, `Schema version ${version}`);
  } catch (error) {
    return fail(name, `Can't be read: ${errorMessage(error)}`);
  }
}

/** How many of SQLite's remarks are shown: one fault can give hundreds. */
const REMARKS = 3;

const damaged = (file: string, remarks: string[]): Check =>
  fail(
    'database integrity',
    `The database is damaged. SQLite says: ${remarks.slice(0, REMARKS).join('; ')}${remarks.length > REMARKS ? '; and more' : ''}. Stop the office (ai-office stop, or its service if it runs as one) and move ${file} aside, with its -wal and -shm files if there are any. Then put back those of a backup. Without one, the next start makes an empty office: what the old one knew of projects, the inbox and tokens is gone, the project folders stay`
  );

const unchecked = (error: unknown): Check =>
  warn('database integrity', `Could not be checked: ${errorMessage(error)}`);

/**
 * SQLite's own check, on a connection of its own that can't write: a running
 * office does not wait for it.
 */
async function checkIntegrity(file: string): Promise<Check> {
  let db: Database | undefined;
  try {
    // SQLite opens a folder to read it, and then calls it damaged
    if (!fs.statSync(file).isFile()) return unchecked(new Error('Not a file'));
    db = new Database(file, { readOnly: true });
    await db.execute('PRAGMA busy_timeout=5000');
    // One more than shown, to know that there are more
    const { rows } = await db.execute(`PRAGMA quick_check(${REMARKS + 1})`);
    const remarks = rows
      .flatMap(row => String(row['quick_check']).split('\n'))
      .filter(line => !line.startsWith('***'));
    return remarks.length === 1 && remarks[0] === 'ok'
      ? ok('database integrity', 'Not damaged')
      : damaged(file, remarks);
  } catch (error) {
    // Too damaged to be examined, unlike locked or unreadable
    const { code = '' } = error as { code?: string };
    return /^SQLITE_(CORRUPT|NOTADB)/.test(code)
      ? damaged(file, [errorMessage(error)])
      : unchecked(error);
  } finally {
    await db?.close();
  }
}

/**
 * Settings that are accepted but change nothing, set as if they would. Most
 * are kept so that older files stay valid.
 */
function checkUnusedSettings(config: OfficeConfig): Check {
  const unused: string[] = [];
  const features = config.global.features;
  if (features?.require_team_approval === false) {
    unused.push('features.require_team_approval: teams always need approval');
  }
  if (features?.require_plan_approval === false) {
    unused.push('features.require_plan_approval: plans always need approval');
  }
  for (const id of config.backends.ids()) {
    if (config.backends.get(id)?.priority !== undefined) {
      unused.push(`priority of backend ${id}`);
    }
  }
  for (const position of config.positions.list()) {
    if (position.default_brave_mode === true) {
      unused.push(`default_brave_mode of position ${position.id}`);
    }
    const sandbox = position.workspace?.sandbox_path;
    if (sandbox !== undefined && sandbox !== './workspace') {
      unused.push(
        `workspace.sandbox_path of position ${position.id}: workers work in the project folder`
      );
    }
  }
  return unused.length === 0
    ? ok('settings', 'None set that has no effect')
    : warn('settings', `These have no effect: ${unused.join('; ')}`);
}

/** Every playbook file is valid, and every playbook a position names exists. */
function checkPlaybooks({ positions, playbooks }: OfficeConfig): Check[] {
  const name = 'playbooks';
  const problems = [
    ...playbooks
      .invalidFiles()
      .map(bad => fail(name, `${bad.file}: ${bad.error}`)),
    ...playbooks
      .shadowedFiles()
      .map(unused => warn(name, `${unused.file}: ${unused.error}`)),
    ...missingPlaybooks(positions.templates(), playbooks).map(m =>
      warn(
        name,
        `Position ${m.position} names ${m.playbooks.join(', ')}, which the office doesn't have: only a project with its own can hire from it`
      )
    ),
  ];
  return problems.length > 0
    ? problems
    : [ok(name, `${playbooks.list().length} valid`)];
}

/**
 * Where the sandbox has the network: by config.yaml for every position, by
 * positions of their own, and by workers hired from a version that did.
 */
async function checkPositionNetwork(
  { global, positions }: OfficeConfig,
  database: OfficeDatabase | undefined
): Promise<Check> {
  const { found, unreadable } = await networkUsers(positions, database);
  const named = (network: OpenNetwork) =>
    found.filter(f => f.network === network).map(f => f.name);
  const [internet, own] = [named('egress'), named('own_network')];
  const lines = [
    ...(global.execution.network === 'none'
      ? []
      : [
          `config.yaml opens ${global.execution.network === 'egress' ? 'the internet' : 'the internet and your own network'} for every position that does not set a \`network\` of its own`,
        ]),
    ...(internet.length === 0
      ? []
      : [`Code of these can reach the internet: ${internet.join(', ')}`]),
    ...(own.length === 0
      ? []
      : [
          `Code of these asks for the internet and your own network, and gets it once you allowed it: ${own.join(', ')}`,
        ]),
    ...(unreadable.length === 0
      ? []
      : [`Could not read the positions of ${unreadable.join(', ')}`]),
  ];
  const text = lines.join('. ') || 'No position opens the network';
  return unreadable.length === 0
    ? ok('position network', text)
    : warn('position network', text);
}

/** The checks of every project that isn't over can be read. */
async function checkProjectChecks(
  database: OfficeDatabase | undefined
): Promise<Check[]> {
  if (database === undefined) return [];
  const checks: Check[] = [];
  let defined = 0;
  for (const project of await database.projects.list()) {
    if (['completed', 'archived', 'cancelled'].includes(project.status)) {
      continue;
    }
    try {
      defined += loadProjectChecks(project.rootDirectory).length;
    } catch (error) {
      checks.push(
        fail(`checks of ${project.name ?? project.id}`, errorMessage(error))
      );
    }
  }
  return checks.length > 0 || defined === 0
    ? checks
    : [ok('checks on hand-in', `${defined} defined by projects`)];
}

/** What stops the workers of a project in this state. */
function howToStop({ id, status }: Project): string {
  if ((ACTIVE_PROJECT_STATES as readonly string[]).includes(status)) {
    return `Stop them: ai-office project pause ${id}, then move it or delete it`;
  }
  if (['completed', 'failed', 'cancelled'].includes(status)) {
    return `Move it, or end them: ai-office project archive ${id}`;
  }
  return `The office doesn't resume it: move it, or delete it: ai-office project delete ${id}`;
}

/**
 * Also the folders workers were left in by a move before 0.3.0: that is where
 * their code runs until a start of the daemon moves them.
 */
async function checkFolderCase(
  database: OfficeDatabase | undefined
): Promise<Check[]> {
  if (database === undefined) return [];
  const workers = await database.workers.listActive();
  const checks: Check[] = [];
  for (const project of await database.projects.list()) {
    if (project.status === 'archived') continue;
    const folders = new Set([
      project.rootDirectory,
      ...workers
        .filter(w => w.config.current_project === project.id)
        .map(w => w.config.root_directory),
    ]);
    for (const folder of folders) {
      if (folder === '' || isCaseInsensitive(folder) !== true) continue;
      const own = folder === project.rootDirectory;
      checks.push(
        warn(
          `folder of ${project.name ?? project.id}`,
          `${own ? '' : 'Workers still work in '}${folder}${own ? '' : ', which'} ${CASE_INSENSITIVE_RISK}. ${own ? '' : "Restart the daemon: it moves them to the project's folder. "}See "A project on a case-insensitive drive" in docs/operations.md`
        )
      );
    }
  }
  return checks;
}

/**
 * No project's workers may reach the data folder. The API refuses such a
 * folder, but a project may have it from before, and a move before 0.3.0 left
 * its workers behind until a start of the daemon moves them.
 */
async function checkProjectFolders(
  home: string,
  database: OfficeDatabase | undefined
): Promise<Check[]> {
  if (database === undefined) return [];
  const denied = [home, getConfigDir(home)];
  const clashes = (folder: string) =>
    folder !== '' && dataFolderClash(folder, denied) !== undefined;
  const workers = await database.workers.listActive();
  const checks: Check[] = [];
  for (const project of await database.projects.list()) {
    // Archived ones have no workers and can't be run again
    if (project.status === 'archived') continue;
    const left = workers.find(
      w =>
        w.config.current_project === project.id &&
        clashes(w.config.root_directory)
    )?.config.root_directory;
    const own = clashes(project.rootDirectory);
    const folder = own ? project.rootDirectory : left;
    if (folder === undefined) continue;
    checks.push(
      warn(
        `folder of ${project.name ?? project.id}`,
        `${own ? '' : 'Workers still work in '}${folder}${own ? '' : ', which'} reaches the office's data folder (${home}): they can read the stored keys and change the settings. ${own ? howToStop(project) : "Restart the daemon: it moves them to the project's folder"}. See "A project that reaches the office's folder" in docs/operations.md`
      )
    );
  }
  return checks;
}

export async function diagnose(options: DiagnoseOptions): Promise<Check[]> {
  const { home, env = process.env } = options;
  let config: OfficeConfig | undefined;
  const checks: Check[] = [];
  // Reading the configuration closes an open secrets.yaml: look first
  const secrets = path.join(getConfigDir(home), 'secrets.yaml');
  const secretsMode = fs.statSync(secrets, { throwIfNoEntry: false })?.mode;
  const secretsWasOpen =
    process.platform !== 'win32' &&
    secretsMode !== undefined &&
    (secretsMode & 0o077) !== 0
      ? secrets
      : undefined;
  try {
    config = loadOfficeConfig({ home, env, initialize: false });
    checks.push(ok('configuration', 'Valid'));
  } catch (error) {
    checks.push(fail('configuration', errorMessage(error)));
  }

  const unknown = unknownFieldsWarning(home);
  if (unknown !== undefined) checks.push(warn('unknown fields', unknown));

  const file = config?.paths.officeDb ?? path.join(home, 'office.db');
  let own: OfficeDatabase | undefined;
  let unopened: unknown;
  if (options.database === undefined && fs.existsSync(file)) {
    try {
      // The doctor only looks: it must leave the file and its log as they are
      own = OfficeDatabase.openExisting(file, { readOnly: true });
    } catch (error) {
      unopened = error;
    }
  }
  const database = options.database ?? own;
  try {
    if (config !== undefined) {
      checks.push(
        checkUnusedSettings(config),
        ...checkPlaybooks(config),
        ...(await checkBackends(config)),
        ...checkModels(config),
        checkWebSearch(config),
        await checkExecution(config, options.execution),
        ...(await checkNetwork(config, database))
      );
    }
    checks.push(
      ...checkPermissions(home, config, secretsWasOpen),
      freeSpace(home),
      await checkSavePoints()
    );
    if (unopened !== undefined) {
      checks.push(
        fail('database', `Can't be read: ${errorMessage(unopened)}`),
        unchecked(unopened)
      );
    } else {
      checks.push(
        await checkMigrations(
          database,
          config?.paths.oldDb ?? path.join(home, 'ceo.db')
        )
      );
    }
    if (database !== undefined) {
      checks.push(await checkIntegrity(database.db.file));
      if (config !== undefined) {
        checks.push(await checkBackups(config, database));
      }
    }
    checks.push(
      ...(config === undefined
        ? []
        : [await checkPositionNetwork(config, database)]),
      ...(await checkProjectChecks(database).catch(() => [])),
      ...(await checkProjectFolders(home, database).catch(() => [])),
      ...(await checkFolderCase(database).catch(() => [])),
      ...(await checkStandingStill(database))
    );
  } finally {
    await own?.close();
  }
  return checks;
}

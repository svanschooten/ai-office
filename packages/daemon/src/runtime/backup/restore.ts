/**
 * Put an office back from a backup (ADR-037). All of it is made ready beside
 * the office first. Then what is there now is set aside, never deleted, and a
 * file says what was moved: a restore that was cut off can always be undone.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { z } from 'zod';
import type {
  GlobalConfig,
  OfficePaths,
} from '@svanschooten/ai-office-core/config';
import {
  serverOf,
  usesOwnVariable,
  type BackendConfig,
} from '@svanschooten/ai-office-core/config/backends';
import { DEFAULT_URLS } from '@svanschooten/ai-office-core/config/providers';
import {
  BackendsConfigSchema,
  GlobalConfigSchema,
} from '@svanschooten/ai-office-core/config/schemas';
import { SecretStore } from '@svanschooten/ai-office-core/config/secret-store';
import { SEARCH_SERVICES } from '@svanschooten/ai-office-core/config/web-search';
import { writeFileAtomic } from '@svanschooten/ai-office-core/config/yaml-edit';
import {
  ConflictError,
  errorMessage,
  NotFoundError,
  UnprocessableError,
} from '@svanschooten/ai-office-core/errors';
import { readBackupCopy } from '../../store/backup-copy';
import {
  connectionsIn,
  filesInBackup,
  foldersInBackup,
  restoreDatabase,
  settleRestored,
  type KnownConnection,
  type Settled,
} from '../../store/backup-restore';
import { Database } from '../../store/database';
import { flush, flushFolder } from '../../store/flush';
import { MIGRATIONS } from '../../store/migrations';
import { OfficeDatabase } from '../../store/office-database';
import {
  backupRisks,
  checkBackupFolder,
  checkLogFolder,
  type Risk,
} from '../settings-guard';
import { notifyUser } from '../user-notices';
import { About } from './backups';
import { isOfficeFile } from './files';
import { differsFromNow, type Differs } from './differs';
import { reachOf, type Reach } from './reach';
import { restoredRisks } from './settings-risks';
import { unpackBackup } from './unpack';

/** What a restore puts in place, in the office's folder. */
const PLACED = [
  'office.db',
  'config/config.yaml',
  'config/backends.yaml',
  'config/names.txt',
  'config/secrets.yaml',
  'positions',
  'playbooks',
  'templates/messages',
  'benchmarks',
];

/** What belongs to the office of before, and goes aside with it. */
const OLD = [
  'office.db-wal',
  'office.db-shm',
  'office.db.upgrading',
  // The token of the CLI: the office writes a new one
  'credentials',
  // Else an office that can't start with the restored settings takes these
  'last-settings.json',
  'server-trial.json',
];

const Marker = z.object({
  /** `moving` and `undoing`: it was cut off, unless it is going on now. */
  state: z.enum(['moving', 'done', 'undoing']),
  at: z.string(),
  backup: z.string(),
  /** The folder with what was there before, in the office's folder. */
  aside: z.string().regex(/^before-restore-[0-9TZ-]+$/),
  /** What was there before. */
  had: z.array(z.enum([...PLACED, ...OLD] as [string, ...string[]])),
});
type Marker = z.output<typeof Marker>;

const markerFile = (home: string) => path.join(home, 'restore.json');

function readMarker(home: string): Marker | undefined {
  const file = markerFile(home);
  if (!fs.existsSync(file)) return undefined;
  return Marker.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
}

function flushFolders(home: string, marker: Marker): void {
  for (const folder of ['.', 'config', 'templates', marker.aside]) {
    const at = path.join(home, folder);
    if (fs.existsSync(at)) flushFolder(at);
  }
}

/** On the disk before anything moves, or a power cut leaves no trace of it. */
function writeMarker(home: string, marker: Marker): void {
  // What moved until now first: `done` may not be there before it
  flushFolders(home, marker);
  writeFileAtomic(markerFile(home), JSON.stringify(marker), 0o600);
  flush(markerFile(home));
  flushFolder(home);
}

/** Throws when a restore was cut off: half of each office is in place. */
export function refuseHalfRestored(home: string): void {
  const marker = readMarker(home);
  if (marker === undefined || marker.state === 'done') return;
  throw new ConflictError(
    'Restoring a backup was cut off halfway. Put back what was there before with: ai-office backup restore --undo'
  );
}

/** What is in a backup, for the user to agree to. */
export interface RestorePlan extends Reach, Differs {
  file: string;
  madeAt: string;
  /** The version of the office that made it. */
  office: string;
  /** What its settings open further than those of now. */
  risks: string[];
  /** Where it listened. It listens on this computer only, until you say so. */
  host?: string | undefined;
  /** Whether there is no office here yet to compare it with. */
  fresh: boolean;
  /** Of its projects, and of routines that work elsewhere. */
  folders: PlannedFolder[];
  /** Model backends that aren't here now, or at another address (`now`). */
  backends: { id: string; address: string; now?: string | undefined }[];
  /** Models it marks private that aren't marked so now. */
  privateModels: string[];
  /** Connections that are new or at another address, or have more tools on. */
  connections: { id: string; address: string; tools: string[] }[];
  /** Its folders for backups and the log that can't be used, and what is instead. */
  refused: string[];
  /** Of what is in it: `restoreBackup` wants the same. */
  checksum: string;
}

export interface PlannedFolder {
  name: string;
  folder: string;
  /** Why no new project could have it. */
  refused?: string | undefined;
}

export interface Restored
  extends RestorePlan, Omit<Settled, 'sameConnections' | 'withoutVariable'> {
  /** The keys to enter, also those that were not in the backup. */
  keys: string[];
  /** Folders that aren't there. */
  missing: PlannedFolder[];
  /** Files in it that aren't the office's, and were left alone. */
  ignored: string[];
  /** Whether the variables a client may name for a key are others in it. */
  otherVariables: boolean;
  /** Where the office of before is; it can be deleted once all is well. */
  aside: string;
}

export interface RestoreDeps {
  paths: OfficePaths;
  /** What settings open further than others. */
  risks: (was: GlobalConfig, is: GlobalConfig) => Risk[];
  /** Whether only this computer reaches an address. */
  isLoopback: (host: string) => boolean;
  /** Why a new project couldn't have a folder, with these settings. */
  refuses: (folder: string, settings: GlobalConfig) => string | undefined;
  /** The free bytes on the disk of a folder. */
  free?: (folder: string) => number;
  now?: () => Date;
}

/** Read a backup whole and say what restoring it does. Changes nothing. */
export async function planRestore(
  file: string,
  deps: RestoreDeps
): Promise<RestorePlan> {
  refuseHalfRestored(deps.paths.home);
  return inStaging(deps.paths.home, async staging => {
    const unpacked = await unpack(file, staging, deps);
    return (await prepare(file, unpacked, staging, deps)).plan;
  });
}

/**
 * Restore the backup `file`, only if it is the one of the checksum `shown`. The
 * office may not run, and the caller has its lock.
 */
export async function restoreBackup(
  file: string,
  deps: RestoreDeps,
  shown?: string
): Promise<Restored> {
  const { paths } = deps;
  refuseHalfRestored(paths.home);
  return inStaging(paths.home, async staging => {
    const unpacked = await unpack(file, staging, deps, shown);
    const { copy, about, schema, files } = unpacked;
    const { settings, plan, held } = await prepare(
      file,
      unpacked,
      staging,
      deps
    );

    const ready = path.join(staging, 'office');
    const wanted = [...files].filter(([name]) => isOfficeFile(name));
    for (const [name, text] of wanted) {
      // Not taken over: it says which variables may leave this computer
      if (name === 'config/api-key-variables.txt') continue;
      write(path.join(ready, name), text);
    }
    const withoutVariables = keepVariablesSafe(settings, paths);
    write(
      path.join(ready, 'config/config.yaml'),
      yaml.stringify(settings.config)
    );
    write(
      path.join(ready, 'config/backends.yaml'),
      yaml.stringify(settings.backends)
    );

    const database = path.join(ready, 'office.db');
    await restoreDatabase(copy, schema, database);
    const db = await Database.open(database);
    let settled: Settled;
    try {
      settled = await settleRestored(db, await knownConnections(paths), held);
    } finally {
      await db.close();
    }
    const withoutKeys = keepKeysSafe(ready, settings, settled, paths);

    const at = (deps.now?.() ?? new Date()).toISOString();
    const aside = `before-restore-${at.replaceAll(/[:.]/g, '-')}`;
    const { sameConnections: _same, withoutVariable, ...paused } = settled;
    const restored: Restored = {
      ...plan,
      ...paused,
      keys: [
        ...new Set([
          ...stillMissing(about.keys, ready),
          ...withoutKeys,
          ...withoutVariables,
          ...withoutVariable.map(id => `connection ${id}`),
        ]),
      ],
      missing: plan.folders.filter(({ folder }) => !fs.existsSync(folder)),
      ignored: [...files.keys()].filter(name => !isOfficeFile(name)),
      otherVariables: differs(files, paths),
      aside: path.join(paths.home, aside),
    };
    await tell(database, restored);
    place(paths.home, ready, { at, backup: path.basename(file), aside });
    return restored;
  });
}

/**
 * Put back what was there before the last restore. What is there now goes
 * aside in its turn. Also finishes one that was cut off.
 */
export function undoRestore(home: string, now = new Date()) {
  const marker = readMarker(home);
  if (marker === undefined) {
    throw new NotFoundError('Restore', 'to undo');
  }
  const from = path.join(home, marker.aside);
  // Else what came after the restore goes aside, with nothing to take its place
  if (
    marker.state === 'done' &&
    !['.', ...PLACED.filter(name => marker.had.includes(name))].every(name =>
      exists(path.join(from, name))
    )
  ) {
    throw new ConflictError(
      `The office of before the restore can't come back, as ${from} is gone or not whole. Nothing was changed.`
    );
  }
  writeMarker(home, { ...marker, state: 'undoing' });
  const aside = path.join(
    home,
    `undone-restore-${now.toISOString().replaceAll(/[:.]/g, '-')}`
  );
  for (const name of [...PLACED, ...OLD]) {
    const had = marker.had.includes(name);
    // Not moved yet when it was cut off, or put back by an earlier try
    if (had && !exists(path.join(from, name))) continue;
    move(path.join(home, name), path.join(aside, name));
    if (had) move(path.join(from, name), path.join(home, name));
  }
  // What moved first, as in `writeMarker`: or a power cut leaves half of it
  flushFolders(home, marker);
  fs.rmSync(markerFile(home));
  // Only empty folders are left of it
  if (exists(from) && filesIn(from) === 0) {
    fs.rmSync(from, { recursive: true });
  }
  return {
    backup: marker.backup,
    restoredAt: marker.at,
    aside: exists(aside) ? aside : undefined,
  };
}

interface Settings {
  config: Record<string, unknown>;
  /** As written, without what the schema fills in. */
  backends: { backends?: Record<string, Partial<BackendConfig>> };
  global: GlobalConfig;
  parsed: Record<string, BackendConfig>;
  /** Where the office listened, when others could reach it there. */
  host?: string | undefined;
}

async function unpack(
  file: string,
  staging: string,
  { free }: RestoreDeps,
  shown?: string
) {
  if (fs.statSync(file, { throwIfNoEntry: false })?.isFile() !== true) {
    throw new NotFoundError('Backup', file);
  }
  const copy = path.join(staging, 'copy.db');
  try {
    // Beside the copy comes the new database with its rows
    const checksum = await unpackBackup(file, copy, {
      copies: 2,
      ...(free && { free }),
    });
    if (shown !== undefined && shown !== checksum) {
      throw new Error(
        'the file was changed after you were shown what is in it. Restore it again to see what it holds now'
      );
    }
    const read = await readBackupCopy(copy);
    const about = About.parse(read.about);
    if (read.schema > MIGRATIONS.at(-1)!.version) {
      throw new Error(
        `it is of version ${about.office} of the office, which is newer than this one. Install that version first`
      );
    }
    return {
      copy,
      about,
      checksum,
      schema: read.schema,
      files: await filesInBackup(copy),
    };
  } catch (error) {
    throw new UnprocessableError(
      `${path.basename(file)} can't be restored: ${errorMessage(error)}. Nothing was changed.`
    );
  }
}

/** Every token ended, and without one the office doesn't open itself. */
function listenHere(settings: Settings, { isLoopback }: RestoreDeps): Settings {
  const { host } = settings.global.server;
  if (isLoopback(host)) return settings;
  const server = settings.config['server'] as { host?: string };
  delete server.host;
  return {
    ...settings,
    host,
    global: GlobalConfigSchema.parse(settings.config),
  };
}

function settingsIn(files: ReadonlyMap<string, string>): Settings {
  const parse = <T extends z.ZodType>(name: string, schema: T, empty = {}) => {
    const raw: unknown = yaml.parse(files.get(name) ?? '') ?? empty;
    const parsed = schema.safeParse(raw);
    if (parsed.success) return { raw, data: parsed.data };
    const [issue] = parsed.error.issues;
    throw new UnprocessableError(
      `The settings in this backup can't be used: ${name}, ${issue!.path.join('.')}: ${issue!.message}. Nothing was changed.`
    );
  };
  const config = parse('config/config.yaml', GlobalConfigSchema);
  const backends = parse('config/backends.yaml', BackendsConfigSchema, {
    backends: {},
  });
  return {
    config: config.raw as Record<string, unknown>,
    backends: backends.raw as Settings['backends'],
    parsed: backends.data.backends,
    global: config.data,
  };
}

/** The settings of now; undefined when there are none that can be read. */
function current<T extends z.ZodType>(
  file: string,
  schema: T
): z.output<T> | undefined {
  try {
    const parsed = schema.safeParse(yaml.parse(fs.readFileSync(file, 'utf8')));
    return parsed.success ? parsed.data : undefined;
  } catch {
    // Broken settings may be why the user restores a backup
    return undefined;
  }
}

/** What the restore will use of the backup, and the plan that says so. */
async function prepare(
  file: string,
  { copy, about, checksum, files }: Awaited<ReturnType<typeof unpack>>,
  staging: string,
  deps: RestoreDeps
): Promise<{
  settings: Settings;
  plan: RestorePlan;
  /** The projects whose folder they may not have. */
  held: string[];
}> {
  const { paths } = deps;
  const now = current(paths.configFile, GlobalConfigSchema);
  const was = now ?? GlobalConfigSchema.parse({});
  const { projects, routines } = await foldersInBackup(copy);
  const fresh = !fs.existsSync(paths.officeDb);
  const { settings, refused } = keepFolders(
    listenHere(settingsIn(files), deps),
    was,
    fresh,
    paths.home,
    projects.map(({ folder }) => folder)
  );
  const { global, host, parsed } = settings;

  const planned = (name: string, folder: string): PlannedFolder => ({
    name,
    folder,
    refused: deps.refuses(folder, global),
  });
  const ofProjects = projects.map(({ id, name, folder }) => ({
    id,
    ...planned(name, folder),
  }));
  const known = new Set(projects.map(({ folder }) => folder));
  const restricted = projects.flatMap(({ name, textRule: rule }) =>
    rule === undefined || rule === 'anywhere' ? [] : [{ name, rule }]
  );
  const logElsewhere = global.log_directory !== was.log_directory;
  return {
    settings,
    held: ofProjects.filter(p => p.refused !== undefined).map(({ id }) => id),
    plan: {
      file,
      madeAt: about.madeAt,
      office: about.office,
      risks: [
        ...deps.risks(was, global),
        ...restoredRisks(was, global),
        ...backupRisks(was, global, restricted),
        ...(logElsewhere
          ? [
              {
                message: `The office writes its log in ${global.log_directory}.`,
              },
            ]
          : []),
      ].map(({ message }) => message),
      host,
      fresh,
      folders: [
        ...ofProjects.map(({ id: _id, ...folder }) => folder),
        ...routines
          .filter(({ folder }) => !known.has(folder))
          .map(({ name, folder }) => planned(`routine ${name}`, folder)),
      ],
      ...otherModels(parsed, (fresh ? undefined : backendsNow(paths)) ?? {}),
      ...reachOf(
        files,
        fresh ? undefined : paths.positionsDir,
        global.execution,
        staging
      ),
      ...(await differsFromNow(files, copy, paths, fresh)),
      connections: moreConnections(
        await connectionsIn(copy),
        await knownConnections(paths)
      ),
      refused,
      checksum,
    },
  };
}

function moreConnections(
  is: ReadonlyMap<string, KnownConnection>,
  was: ReadonlyMap<string, KnownConnection>
): RestorePlan['connections'] {
  return [...is].flatMap(([id, { url, tools }]) => {
    const before = was.get(id);
    const same = before?.url === url;
    const more = same ? tools.filter(t => !before.tools.includes(t)) : tools;
    return same && more.length === 0 ? [] : [{ id, address: url, tools: more }];
  });
}

/**
 * Folders of now stay: where backups go, with how many are kept, where the log
 * goes, and the file with names, whose text is in the backup. What isn't set
 * now is as in the backup, if the user could have chosen it.
 */
function keepFolders(
  settings: Settings,
  was: GlobalConfig,
  fresh: boolean,
  home: string,
  projects: readonly string[]
): { settings: Settings; refused: string[] } {
  const { config, global } = settings;
  const refused: string[] = [];
  const passes = (check: () => void, instead: string) => {
    try {
      check();
      return true;
    } catch (error) {
      const why = errorMessage(error).replace(
        /^Validation failed for /,
        'The '
      );
      refused.push(`${why}. ${instead}`);
      return false;
    }
  };
  config['names_file'] = was.names_file;
  const { folder } = global.backups;
  if (was.backups.folder !== undefined) {
    config['backups'] = was.backups;
  } else if (
    folder !== undefined &&
    !passes(
      () => checkBackupFolder(folder, home, projects),
      'So the office will have no folder for backups: choose one with `ai-office backup folder <folder>`'
    )
  ) {
    delete (config['backups'] as { folder?: string }).folder;
  }
  const log = global.log_directory;
  if (
    log !== was.log_directory &&
    (!fresh ||
      !passes(
        () => checkLogFolder(log, home, projects),
        `So the log goes to ${was.log_directory}`
      ))
  ) {
    config['log_directory'] = was.log_directory;
  }
  // A file may be there that listening would remove
  const { socket } = global.server;
  if (typeof socket === 'string' && socket !== was.server.socket) {
    (config['server'] as { socket?: unknown }).socket =
      was.server.socket ?? false;
  }
  return {
    settings: { ...settings, global: GlobalConfigSchema.parse(config) },
    refused,
  };
}

function addressOf({ type, url }: BackendConfig): string {
  const own = DEFAULT_URLS[type as keyof typeof DEFAULT_URLS] as
    string | undefined;
  const address = url === undefined || url === '' ? own : url;
  if (address === undefined) return type;
  const { protocol, host, pathname } = new URL(address);
  return `${protocol}//${host}${pathname.replace(/\/+$/, '')}`;
}

/** Where text would go, or be allowed to go, that it doesn't now. */
function otherModels(
  backends: Record<string, BackendConfig>,
  now: Record<string, BackendConfig>
): Pick<RestorePlan, 'backends' | 'privateModels'> {
  const all = Object.entries(backends).map(([id, backend]) => ({
    id,
    backend,
    before: Object.hasOwn(now, id) ? now[id] : undefined,
  }));
  return {
    backends: all.flatMap(({ id, backend, before }) => {
      const address = addressOf(backend);
      const was = before && addressOf(before);
      return was === address ? [] : [{ id, address, now: was }];
    }),
    privateModels: all.flatMap(({ id, backend, before }) =>
      (backend.private_models ?? [])
        .filter(model => before?.private_models?.includes(model) !== true)
        .map(model => `${id}: ${model === '*' ? 'all its models' : model}`)
    ),
  };
}

const backendsNow = (paths: OfficePaths) =>
  current(paths.backendsFile, BackendsConfigSchema)?.backends;

/**
 * A variable is read on this computer and sent where the settings say: it
 * stays only for the server it was for, or the provider's own. Says whose
 * was taken out.
 */
function keepVariablesSafe(settings: Settings, paths: OfficePaths): string[] {
  const out: string[] = [];
  const now = backendsNow(paths) ?? {};
  for (const [id, backend] of Object.entries(settings.parsed)) {
    const before = Object.hasOwn(now, id) ? now[id] : undefined;
    // Writes what it is asked to a file, wherever that is
    const written = settings.backends.backends![id]!;
    if (backend.record !== before?.record) delete written.record;
    if (backend.api_key_env === undefined || usesOwnVariable(backend)) continue;
    if (
      before?.api_key_env === backend.api_key_env &&
      serverOf(before) === serverOf(backend)
    ) {
      continue;
    }
    delete written.api_key_env;
    out.push(`backend ${id}`);
  }
  const { service, api_key_env: name } = settings.global.web.search;
  if (name !== undefined) {
    const search = current(paths.configFile, GlobalConfigSchema)?.web.search;
    const own = service !== undefined && SEARCH_SERVICES[service].env === name;
    const same = search?.service === service && search?.api_key_env === name;
    if (!own && !same) {
      const web = settings.config['web'] as {
        search: { api_key_env?: string };
      };
      delete web.search.api_key_env;
      out.push(`search service ${service ?? ''}`.trim());
    }
  }
  return out;
}

/** The keys of now, for the servers they were given for. Says whose are out. */
function keepKeysSafe(
  ready: string,
  { parsed: backends }: Settings,
  { sameConnections }: Settled,
  paths: OfficePaths
): string[] {
  const now = backendsNow(paths);
  const stays = (id: string) => {
    const backend = Object.hasOwn(backends, id) ? backends[id] : undefined;
    if (backend === undefined) return false;
    const before =
      now !== undefined && Object.hasOwn(now, id) ? now[id] : undefined;
    // Which server it was for isn't known; the provider's own is safe
    const server = serverOf(before ?? { type: backend.type });
    return serverOf(backend) === server;
  };
  const target = path.join(ready, 'config/secrets.yaml');
  const secrets = () => {
    fs.chmodSync(target, 0o600);
    return new SecretStore(target);
  };
  let out: string[] = [];
  if (fs.existsSync(paths.secretsFile)) {
    write(target, fs.readFileSync(paths.secretsFile, 'utf8'));
    out = secrets().keepOnly((what, id) =>
      what === 'backend' ? stays(id) : sameConnections.includes(id)
    );
  }
  // One typed into backends.yaml, which goes aside with it
  for (const [id, { api_key: key }] of Object.entries(now ?? {})) {
    if (key === undefined || key === '' || !stays(id)) continue;
    const store = new SecretStore(target);
    if (store.backendKey(id) === undefined) store.setBackendKey(id, key);
  }
  return out;
}

/** Of the keys that weren't in the backup, those that aren't here either. */
function stillMissing(keys: string[], ready: string): string[] {
  const target = path.join(ready, 'config/secrets.yaml');
  const held = fs.existsSync(target) ? new SecretStore(target).held() : [];
  return keys.filter(key => {
    const typed = /^backends\.(.+)\.api_key$/.exec(key)?.[1];
    return !held.includes(typed === undefined ? key : `backend ${typed}`);
  });
}

async function knownConnections(
  paths: OfficePaths
): Promise<ReadonlyMap<string, KnownConnection>> {
  if (!fs.existsSync(paths.officeDb)) return new Map();
  try {
    return await connectionsIn(paths.officeDb);
  } catch {
    // Damaged, or from before there were any: then no key is sent anywhere
    return new Map();
  }
}

function differs(
  files: ReadonlyMap<string, string>,
  paths: OfficePaths
): boolean {
  const theirs = files.get('config/api-key-variables.txt');
  if (theirs === undefined) return false;
  const ours = fs.existsSync(paths.keyVariablesFile)
    ? fs.readFileSync(paths.keyVariablesFile, 'utf8')
    : '';
  return theirs !== ours;
}

/** What the user has to look at, as lines of Markdown. */
export function toLookAt(restored: Restored): string[] {
  const list = (title: string, items: string[]) =>
    items.length === 0 ? [] : [title, ...items.map(item => `- ${item}`), ''];
  const { keys, projects, routines, missing, calls, forCeo, ignored } =
    restored;
  return [
    ...list('Keys and sign-ins to enter again:', keys),
    ...list(
      'Projects that were at work or waited for you, and are paused:',
      projects
    ),
    ...list('Routines that are paused:', routines),
    ...list(
      "Folders that a new project couldn't have. Move the project, or resume it only if you know the folder:",
      restored.folders.flatMap(({ name, folder, refused }) =>
        refused === undefined ? [] : [`${name}: ${folder}. ${refused}`]
      )
    ),
    ...list(
      "Projects whose folder isn't there. Put it back, or say where it is with `ai-office project move <folder> <id>`:",
      missing.map(({ name, folder }) => `${name}: ${folder}`)
    ),
    ...(calls === 0
      ? []
      : [
          `Requests of workers to connections that waited and are closed now, as they may have been sent since: ${calls}`,
          '',
        ]),
    ...(forCeo === 0
      ? []
      : [
          `Messages that waited for the CEO, which answers them now, also if it did so before: ${forCeo}`,
          '',
        ]),
    ...list('Not files of the office, and left out:', ignored),
    ...(restored.otherVariables
      ? [
          'The backup allows other variables for keys. Yours were kept: see config/api-key-variables.txt.',
          '',
        ]
      : []),
    ...(restored.host === undefined
      ? []
      : [
          `The office listened on ${restored.host}, and other devices could reach it. Now only this computer can. Make a token with \`ai-office token create --name <device> --scopes read,interact,approve\`, then set \`server.host\` again.`,
          '',
        ]),
    ...list("Folders of the backup that can't be used:", restored.refused),
    'A position that may reach your own network asks you for that again.',
    'Every tool of a connection asks you first again, and everyone has to sign in again.',
    'Text rules, the connections of projects and what the office remembers of you are those of the day of the backup, also what you changed or erased since.',
  ];
}

async function tell(database: string, restored: Restored): Promise<void> {
  const office = new OfficeDatabase(database);
  try {
    await notifyUser(office.messages, {
      notify: { kind: 'problems', text: 'A backup was restored' },
      subject: 'A backup was restored',
      markdown: [
        `The office is as it was on ${restored.madeAt.slice(0, 16).replace('T', ' at ')} UTC. No project or routine goes on by itself: look at what is below first.`,
        '',
        ...toLookAt(restored),
        '',
        `The office of before is in \`${restored.aside}\`. It holds your keys: delete it once all is well.`,
      ].join('\n'),
    });
    // Only the file itself is put in place
    await office.db.foldLog();
  } finally {
    await office.db.close();
  }
}

function place(
  home: string,
  ready: string,
  { at, backup, aside }: Pick<Marker, 'at' | 'backup' | 'aside'>
): void {
  const had = [...PLACED, ...OLD].filter(name => exists(path.join(home, name)));
  const log = path.join(ready, 'office.db-wal');
  if ((fs.statSync(log, { throwIfNoEntry: false })?.size ?? 0) > 0) {
    throw new Error('The database of the backup is not whole yet');
  }
  flushAll(ready);
  const marker: Marker = { state: 'moving', at, backup, aside, had };
  fs.mkdirSync(path.join(home, aside), { mode: 0o700 });
  writeMarker(home, marker);
  try {
    for (const name of had) {
      move(path.join(home, name), path.join(home, aside, name));
    }
    for (const name of PLACED) {
      move(path.join(ready, name), path.join(home, name));
    }
    writeMarker(home, { ...marker, state: 'done' });
  } catch (error) {
    undoRestore(home);
    throw new UnprocessableError(
      `The backup could not be put in place, so the office is as it was: ${errorMessage(error)}`
    );
  }
}

const filesIn = (folder: string) =>
  fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory()).length;

/** Also a link that leads nowhere. */
const exists = (file: string) =>
  fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;

function move(from: string, to: string): void {
  if (!exists(from)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
  fs.renameSync(from, to);
}

function flushAll(folder: string): void {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) flushAll(file);
    else flush(file);
  }
  flushFolder(folder);
}

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o600 });
}

/** In the office's folder: moving from there to its place can't stop halfway. */
async function inStaging<T>(
  home: string,
  work: (folder: string) => Promise<T>
): Promise<T> {
  fs.mkdirSync(home, { recursive: true });
  const folder = fs.mkdtempSync(path.join(home, 'restoring-'));
  try {
    return await work(folder);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * What a client's change to the settings is checked for beyond the schema:
 * folders it may not use, and what gives workers more reach, which the user
 * has to agree to (ADR-027). For the server's settings that is done in
 * `api/server-settings.ts`.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { GlobalConfig } from '@svanschooten/ai-office-core/config';
import {
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { canonicalJson } from '@svanschooten/ai-office-core/events';
import {
  isDaemonLog,
  makeLogFolder,
} from '@svanschooten/ai-office-core/log-files';
import { resolvePath } from '@svanschooten/ai-office-core/paths';
import { dataFolderClash, isInside, realpathLoose } from './data-folder';

export interface Risk {
  /** The setting, e.g. `execution.network`. */
  path: string;
  message: string;
}

/** The roots new projects may be in; the user's home folder by default. */
function rootsOf(settings: GlobalConfig, home: string): string[] {
  return (settings.workspace_roots ?? [os.homedir()]).map(root =>
    realpathLoose(resolvePath(root, home))
  );
}

/** What the change opens further than `before` did. */
export function risksOf(
  before: GlobalConfig,
  after: GlobalConfig,
  home: string
): Risk[] {
  const risks: Risk[] = [];
  const add = (at: string, message: string) =>
    risks.push({ path: at, message });
  const [was, is] = [before.execution, after.execution];
  if (is.network === 'egress' && was.network === 'none') {
    add(
      'execution.network',
      'Code that workers run can reach the internet, and so send project files there. It can not reach your own network or this machine.'
    );
  }
  if (is.network === 'own_network' && was.network !== 'own_network') {
    add(
      'execution.network',
      'Code that workers run can reach the internet and your own network, such as your router, other computers and, with bwrap, services on this machine. It can send what it finds there, and project files, to the internet.'
    );
  }
  if (!is.quad9 && was.quad9) {
    add(
      'execution.quad9',
      "Code that may reach the internet only can also ask this computer's own name server, often your router. It can look up the names of devices in your house there, but not reach them."
    );
  }
  const turnedOn = was.runner === 'disabled' && is.runner !== 'disabled';
  if (turnedOn || (is.runner === 'bwrap' && was.runner !== 'bwrap')) {
    const runs =
      'Workers can run code and commands on this machine, in a sandbox.';
    const unlimited =
      "Where systemd can't set them, bwrap has no memory, processor or process limits, so code that workers run can slow down or fill this machine.";
    add(
      'execution.runner',
      [
        ...(turnedOn ? [runs] : []),
        ...(is.runner === 'bwrap' ? [unlimited] : []),
      ].join(' ')
    );
  }
  for (const key of ['image', 'browser_image'] as const) {
    if (is[key] !== was[key]) {
      add(
        `execution.${key}`,
        `This machine downloads ${is[key]} and runs it with your project folders. Only use an image you trust.`
      );
    }
  }
  const variables = Object.keys(is.env).filter(
    name => is.env[name] !== was.env[name]
  );
  if (variables.length > 0) {
    add(
      'execution.env',
      `All code that workers run can read ${variables.join(', ')}. Don't put a key there that they shouldn't have.`
    );
  }
  if (after.web.allow_private && !before.web.allow_private) {
    add(
      'web.allow_private',
      'Workers can open pages on this machine and your local network, such as a router or another service without a password.'
    );
  }
  const allowed = rootsOf(before, home);
  const wider = rootsOf(after, home).filter(
    root => !allowed.some(old => isInside(root, old))
  );
  if (wider.length > 0) {
    add(
      'workspace_roots',
      `New projects may be in ${wider.join(', ')}, and their workers read and change the files of their project.`
    );
  }
  return risks;
}

/** Whether a setting is a path from the root or the user's home folder. */
const isAnchored = (folder: string) =>
  path.isAbsolute(folder) || folder === '~' || folder.startsWith('~/');

/**
 * Refuse folders the office can't work with, or that would let a client fill
 * or delete files elsewhere. Only those that changed are looked at.
 */
export function checkFolders(
  before: GlobalConfig,
  after: GlobalConfig,
  { home, projects }: { home: string; projects: readonly string[] }
): void {
  const changed = (key: 'workspace_roots' | 'log_directory') =>
    canonicalJson(before[key] ?? null) !== canonicalJson(after[key] ?? null);
  if (changed('workspace_roots')) {
    for (const root of after.workspace_roots ?? []) {
      if (before.workspace_roots?.includes(root) === true) continue;
      const refuse = (why: string) => {
        throw new ValidationError('workspace_roots', `${root} ${why}`);
      };
      if (!isAnchored(root)) refuse('must be an absolute path or start with ~');
      const folder = resolvePath(root, home);
      if (!isFolder(folder)) refuse('is not a folder the office can open');
      if (dataFolderClash(folder, [home]) === 'inside') {
        refuse("is in the office's own folder, where projects can't be");
      }
    }
  }
  const { folder } = after.backups;
  if (folder !== undefined && folder !== before.backups.folder) {
    checkBackupFolder(folder, home, projects);
  }
  if (changed('log_directory'))
    checkLogFolder(after.log_directory, home, projects);
}

/** Refuse a folder that backups can't go to. */
export function checkBackupFolder(
  setting: string,
  home: string,
  projects: readonly string[]
): void {
  const refuse = (why: string): never => {
    throw new ValidationError('backups.folder', `${setting} ${why}`);
  };
  if (!isAnchored(setting)) refuse('must be an absolute path or start with ~');
  const folder = resolvePath(setting, home);
  // Not made here: a disk that isn't there would get its backups elsewhere
  if (!isFolder(folder)) refuse('is not a folder the office can open');
  if (dataFolderClash(folder, [home]) !== undefined) {
    refuse("is in or around the office's own folder: choose one of its own");
  }
  if (dataFolderClash(folder, projects) !== undefined) {
    refuse('is in or around a project folder: choose one of its own');
  }
}

/** What goes to a new folder for backups, for the user to agree to. */
export function backupRisks(
  before: GlobalConfig,
  after: GlobalConfig,
  restricted: readonly { name: string; rule: string }[]
): Risk[] {
  const { folder } = after.backups;
  if (folder === undefined || folder === before.backups.folder) return [];
  const names = restricted.map(({ name, rule }) => `${name} (${rule})`);
  return [
    {
      path: 'backups.folder',
      message: [
        `Backups in ${folder} hold your conversations and the text of all projects, readable by who can open that folder. The keys that the office keeps for you are not in them.`,
        ...(names.length === 0
          ? []
          : [
              `That includes projects whose text may only go to some models: ${names.join(', ')}.`,
            ]),
      ].join(' '),
    },
  ];
}

/** Refuse a folder that the log can't go to. */
export function checkLogFolder(
  setting: string,
  home: string,
  projects: readonly string[]
): void {
  const refuse = (why: string): never => {
    throw new ValidationError('log_directory', `${setting} ${why}`);
  };
  if (!isAnchored(setting)) refuse('must be an absolute path or start with ~');
  const folder = resolvePath(setting, home);
  // Workers could read what other projects do, or change it
  if (dataFolderClash(folder, projects) === 'inside') {
    refuse('is in a project folder, where workers can read and change it');
  }
  if (!fs.existsSync(folder)) return;
  let files: string[] = [];
  try {
    files = fs.readdirSync(folder);
  } catch {
    refuse('is not a folder the office can open');
  }
  // Old logs are deleted there: never beside anything else
  if (!files.every(isDaemonLog)) {
    refuse(
      'already has other files in it: choose a new or empty folder, or one that only has logs of the office'
    );
  }
}

/** Make a new log folder now, so one that can't be made is not saved. */
export function prepareLogFolder(
  before: GlobalConfig,
  after: GlobalConfig,
  home: string
): void {
  if (before.log_directory === after.log_directory) return;
  try {
    makeLogFolder(resolvePath(after.log_directory, home));
  } catch (error) {
    throw new ValidationError(
      'log_directory',
      `can't be written: ${errorMessage(error)}`
    );
  }
}

function isFolder(folder: string): boolean {
  try {
    return fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

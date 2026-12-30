/**
 * Backups (ADR-037). Each is one file: a compressed copy of the database, with
 * the office's own files in a table of it, and never a key.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pipeline } from 'stream/promises';
import { createGunzip, createGzip } from 'zlib';
import { z } from 'zod';
import type { OfficePaths } from '@svanschooten/ai-office-core/config';
import {
  ConflictError,
  errorMessage,
  NotFoundError,
  UnprocessableError,
} from '@svanschooten/ai-office-core/errors';
import { resolvePath } from '@svanschooten/ai-office-core/paths';
import {
  copyForBackup,
  readBackupCopy,
  type BackupCopy,
} from '../../store/backup-copy';
import { MIGRATIONS } from '../../store/migrations';
import { OFFICE_VERSION } from '../../version';
import { dataFolderClash } from '../data-folder';
import { officeFiles } from './files';

/** In UTC, so that names sort by time also when the clock changes. */
const NAME = /^ai-office-(\d{4}-\d\d-\d\d)T(\d\d)(\d\d)(\d\d)Z\.db\.gz$/;

const About = z.object({
  madeAt: z.string(),
  office: z.string(),
  /** Whose keys were left out. */
  keys: z.array(z.string()),
});

export interface Backup {
  /** The name of its file. */
  name: string;
  madeAt: string;
  bytes: number;
}

export interface CheckedBackup extends Backup {
  /** The version of the office that made it. */
  office: string;
  /** Whether this version of the office can open it. */
  usable: boolean;
  /** How many files of the office are in it. */
  files: number;
  /** The keys to enter again after restoring it. */
  keys: string[];
  /** Where the projects are, as their folders are not in it. */
  projects: { name?: string | undefined; folder: string }[];
}

export interface BackupsDeps {
  paths: OfficePaths;
  /** `backups.folder`, if the user chose one. */
  folder: () => string | undefined;
  /** The folders of all projects. */
  projects: () => string[];
  /** Whose keys the office holds. */
  keys: () => string[];
  now?: () => Date;
}

export class Backups {
  private busy = false;

  constructor(private readonly deps: BackupsDeps) {}

  /** The backups in the folder, newest first; none when there is no folder. */
  list(): { folder: string | undefined; items: Backup[] } {
    const folder = this.deps.folder();
    if (folder === undefined) return { folder, items: [] };
    const at = this.folder();
    const items = fs
      .readdirSync(at)
      .flatMap(name => describe(at, name) ?? [])
      .sort((a, b) => b.name.localeCompare(a.name));
    return { folder, items };
  }

  /** Make one now, and read it back from where it was put. */
  async make(): Promise<CheckedBackup> {
    if (this.busy) throw new ConflictError('A backup is being made already');
    this.busy = true;
    try {
      const folder = this.folder();
      const now = (this.deps.now?.() ?? new Date()).toISOString();
      const name = `ai-office-${now.slice(0, 19).replaceAll(':', '')}Z.db.gz`;
      const target = path.join(folder, name);
      if (fs.existsSync(target)) {
        throw new ConflictError('A backup was made just now: wait a second');
      }
      const { files, withoutKeys } = officeFiles(this.deps.paths);
      // What is only half there has another name, so nobody restores it
      const partial = `${target}.partial`;
      try {
        await inScratch(async scratch => {
          const copy = path.join(scratch, 'copy.db');
          await copyForBackup(this.deps.paths.officeDb, copy, {
            files,
            about: fromDatabase =>
              ({
                madeAt: now,
                office: OFFICE_VERSION,
                keys: [...this.deps.keys(), ...withoutKeys, ...fromDatabase],
              }) satisfies z.input<typeof About>,
          });
          await pipeline(
            fs.createReadStream(copy),
            createGzip(),
            fs.createWriteStream(partial, { flags: 'wx', mode: 0o600 })
          );
        });
        const checked = await this.read(partial, name);
        fs.renameSync(partial, target);
        return checked;
      } catch (error) {
        fs.rmSync(partial, { force: true });
        throw new UnprocessableError(
          `No backup was made in ${folder}: ${errorMessage(error)}`
        );
      }
    } finally {
      this.busy = false;
    }
  }

  /** Read one whole, and say what is in it. */
  async check(name: string): Promise<CheckedBackup> {
    const folder = this.folder();
    if (describe(folder, name) === undefined) {
      throw new NotFoundError('Backup', name);
    }
    try {
      return await this.read(path.join(folder, name), name);
    } catch (error) {
      throw new UnprocessableError(
        `${name} is damaged and can't be restored: ${errorMessage(error)}`
      );
    }
  }

  private async read(file: string, name: string): Promise<CheckedBackup> {
    const { about, copy } = await inScratch(async scratch => {
      const unpacked = path.join(scratch, 'copy.db');
      await pipeline(
        fs.createReadStream(file),
        createGunzip(),
        fs.createWriteStream(unpacked, { mode: 0o600 })
      );
      const read: BackupCopy = await readBackupCopy(unpacked);
      return { about: About.parse(read.about), copy: read };
    });
    return {
      name,
      madeAt: about.madeAt,
      bytes: fs.statSync(file).size,
      office: about.office,
      usable: copy.schema <= (MIGRATIONS.at(-1)?.version ?? 0),
      files: copy.files.length,
      keys: about.keys,
      projects: copy.projects,
    };
  }

  /** The folder to use, which has to be there: it may be on another disk. */
  private folder(): string {
    const setting = this.deps.folder();
    if (setting === undefined) {
      throw new ConflictError(
        'No folder is set for backups. Choose one with: ai-office backup folder <folder>'
      );
    }
    const folder = resolvePath(setting, this.deps.paths.home);
    if (
      fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true
    ) {
      throw new UnprocessableError(
        `The folder for backups isn't there: ${folder}. Is its disk connected?`
      );
    }
    // Also one that was written in the file, or a project that moved
    if (dataFolderClash(folder, this.deps.projects()) !== undefined) {
      throw new UnprocessableError(
        `The folder for backups is in or around the folder of a project: ${folder}. Choose one of its own, where no worker comes.`
      );
    }
    return folder;
  }
}

/** Undefined for a file that isn't a backup of the office. */
function describe(folder: string, name: string): Backup | undefined {
  const [, day, hours, minutes, seconds] = NAME.exec(name) ?? [];
  if (day === undefined) return undefined;
  const stats = fs.lstatSync(path.join(folder, name), {
    throwIfNoEntry: false,
  });
  if (stats?.isFile() !== true) return undefined;
  return {
    name,
    madeAt: `${day}T${hours}:${minutes}:${seconds}.000Z`,
    bytes: stats.size,
  };
}

/** Work in a folder that only this user can read, and that goes afterwards. */
async function inScratch<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-backup-'));
  try {
    return await work(folder);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

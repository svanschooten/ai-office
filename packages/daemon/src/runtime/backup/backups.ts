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
import { Logger } from '@svanschooten/ai-office-core/logger';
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
import { toKeep, type BackupSettings } from './rotation';

/** The office that made it, and when. In UTC, so that names sort by time also when the clock changes. */
const NAME =
  /^ai-office-([0-9a-f]{8})-(\d{4}-\d\d-\d\d)T(\d\d)(\d\d)(\d\d)Z\.db\.gz$/;

export const About = z.object({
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
  /** Whether this office made it: only those are ever removed. */
  own: boolean;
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

export interface MadeBackup extends CheckedBackup {
  /** The older ones that were not to be kept. */
  removed: string[];
}

export interface BackupsDeps {
  paths: OfficePaths;
  /** The folder for them, if the user chose one, and which to keep. */
  settings: () => BackupSettings;
  /** Tells this office from others, in hexadecimal. */
  office: () => Promise<string>;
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
  async list(): Promise<{ folder: string | undefined; items: Backup[] }> {
    const { folder } = this.deps.settings();
    if (folder === undefined) return { folder, items: [] };
    const at = this.folder();
    const own = await this.own();
    const items = fs
      .readdirSync(at)
      .flatMap(name => describe(at, name, own) ?? [])
      .sort((a, b) => b.madeAt.localeCompare(a.madeAt));
    return { folder, items };
  }

  /**
   * Make one now, and read it back from where it was put. Then remove those
   * of this office that are not to be kept any more.
   */
  async make(): Promise<MadeBackup> {
    if (this.busy) throw new ConflictError('A backup is being made already');
    this.busy = true;
    try {
      const folder = this.folder();
      const now = (this.deps.now?.() ?? new Date()).toISOString();
      const own = await this.own();
      const name = `ai-office-${own}-${now.slice(0, 19).replaceAll(':', '')}Z.db.gz`;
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
            // On the disk before older ones go: it may be pulled out after that
            fs.createWriteStream(partial, {
              flags: 'wx',
              mode: 0o600,
              flush: true,
            })
          );
        });
        const checked = await this.read(partial, name, own);
        fs.renameSync(partial, target);
        return { ...checked, removed: await this.rotate(folder) };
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
    const own = await this.own();
    if (describe(folder, name, own) === undefined) {
      throw new NotFoundError('Backup', name);
    }
    try {
      return await this.read(path.join(folder, name), name, own);
    } catch (error) {
      throw new UnprocessableError(
        `${name} is damaged and can't be restored: ${errorMessage(error)}`
      );
    }
  }

  private async own(): Promise<string> {
    return (await this.deps.office()).slice(0, 8);
  }

  private async rotate(folder: string): Promise<string[]> {
    const { items } = await this.list();
    const own = items
      .filter(item => item.own)
      .map(({ name, madeAt }) => ({ name, at: new Date(madeAt) }));
    const kept = toKeep(
      own.map(({ at }) => at),
      this.deps.settings()
    );
    return own
      .filter(({ at }) => !kept.has(at))
      .map(({ name }) => name)
      .filter(name => {
        try {
          fs.rmSync(path.join(folder, name));
          return true;
        } catch (error) {
          // The new one is there all the same, and the next one tries again
          Logger.warn('Could not remove an old backup', {
            name,
            error: errorMessage(error),
          });
          return false;
        }
      });
  }

  private async read(
    file: string,
    name: string,
    own: string
  ): Promise<CheckedBackup> {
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
      own: NAME.exec(name)?.[1] === own,
      office: about.office,
      usable: copy.schema <= (MIGRATIONS.at(-1)?.version ?? 0),
      files: copy.files.length,
      keys: about.keys,
      projects: copy.projects,
    };
  }

  /** The folder to use, which has to be there: it may be on another disk. */
  private folder(): string {
    const setting = this.deps.settings().folder;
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
function describe(
  folder: string,
  name: string,
  own: string
): Backup | undefined {
  const [, office, day, hours, minutes, seconds] = NAME.exec(name) ?? [];
  if (day === undefined) return undefined;
  const stats = fs.lstatSync(path.join(folder, name), {
    throwIfNoEntry: false,
  });
  if (stats?.isFile() !== true) return undefined;
  return {
    name,
    madeAt: `${day}T${hours}:${minutes}:${seconds}.000Z`,
    bytes: stats.size,
    own: office === own,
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

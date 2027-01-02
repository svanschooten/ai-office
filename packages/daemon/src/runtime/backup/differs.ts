/**
 * What else of the office is another than now after a restore, for the plan to
 * say: its own playbooks and message templates, what it remembers, and the
 * positions of workers hired.
 */
import type { OfficePaths } from '@svanschooten/ai-office-core/config';
import { workOfOffice, type WorkOfOffice } from '../../store/backup-restore';
import { isOfficeFile, textsIn } from './files';

export interface Differing {
  name: string;
  /** `now`: not in the backup. `backup`: not here now. */
  only?: 'now' | 'backup' | undefined;
}

export interface Differs {
  playbooks: Differing[];
  messageTemplates: Differing[];
  /** Workers hired, who get another version of their position. */
  workers: string[];
  /** Facts: only here now, only in the backup, and worded otherwise there. */
  memory: { gone: number; back: number; changed: number };
}

function files(
  backup: ReadonlyMap<string, string>,
  home: string,
  folder: 'playbooks' | 'templates/messages'
): Differing[] {
  const now = textsIn(home, folder);
  const then = new Map(
    [...backup].filter(
      ([name]) => name.startsWith(`${folder}/`) && isOfficeFile(name)
    )
  );
  const names = [...new Set([...now.keys(), ...then.keys()])].sort();
  return names.flatMap(file => {
    if (now.get(file) === then.get(file)) return [];
    const name = file.slice(folder.length + 1).replace(/\.md$/, '');
    const only = !then.has(file) ? 'now' : !now.has(file) ? 'backup' : undefined;
    return [{ name, ...(only && { only }) }];
  });
}

function database(
  now: WorkOfOffice,
  then: WorkOfOffice
): Pick<Differs, 'workers' | 'memory'> {
  const facts = [...now.memory];
  return {
    workers: [...then.workers].flatMap(([id, { name, version }]) => {
      const here = now.workers.get(id);
      return here === undefined || here.version === version ? [] : [name];
    }),
    memory: {
      gone: facts.filter(([n]) => !then.memory.has(n)).length,
      back: [...then.memory.keys()].filter(n => !now.memory.has(n)).length,
      changed: facts.filter(
        ([n, text]) => then.memory.has(n) && then.memory.get(n) !== text
      ).length,
    },
  };
}

/** Nothing for a new office: there is nothing to compare with. */
export async function differsFromNow(
  backup: ReadonlyMap<string, string>,
  copy: string,
  paths: OfficePaths,
  fresh: boolean
): Promise<Differs> {
  const none = {
    playbooks: [],
    messageTemplates: [],
    workers: [],
    memory: { gone: 0, back: 0, changed: 0 },
  };
  if (fresh) return none;
  // A damaged database may be why the user restores a backup
  const now = await workOfOffice(paths.officeDb).catch(() => undefined);
  return {
    ...none,
    playbooks: files(backup, paths.home, 'playbooks'),
    messageTemplates: files(backup, paths.home, 'templates/messages'),
    ...(now && database(now, await workOfOffice(copy))),
  };
}

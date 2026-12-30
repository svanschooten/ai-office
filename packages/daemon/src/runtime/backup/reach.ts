/**
 * Which positions of a backup may do more than those of now, for the user to
 * see before a restore (ADR-037). Both are read the way the office reads them:
 * a position without a file of its own is the one that ships with the office.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  packageRoot,
  TemplateRegistry,
  type GlobalConfig,
  type PositionConfig,
} from '@svanschooten/ai-office-core/config';
import { canonicalJson } from '@svanschooten/ai-office-core/events';
import { resolveToolIds } from '@svanschooten/ai-office-core/position-tools';
import { roleOf } from '@svanschooten/ai-office-core/roles';
import { roleToolIds } from '@svanschooten/ai-office-core/tool-catalog';
import { isOfficeFile } from './files';

export interface Reach {
  /** Those that may do more, with what that is. */
  positions: { id: string; isNew: boolean; more: string[] }[];
  /** How many others are new or differ, such as in their instructions. */
  otherPositions: number;
}

const NETWORKS = ['none', 'egress', 'own_network'] as const;

/** What of `is` isn't in `was`. */
const added = (is: readonly string[], was: readonly string[]) =>
  is.filter(one => !was.includes(one));

/** What `is` may do that `was` may not; all of it for a new one. */
function moreThan(
  was: PositionConfig | undefined,
  is: PositionConfig,
  office: GlobalConfig['execution']
): string[] {
  const more: string[] = [];
  const say = (what: string, items: readonly string[]) => {
    if (items.length > 0) more.push(`${what} ${items.join(', ')}`);
  };
  const role = roleOf(is);
  if (role !== 'worker' && (was === undefined || roleOf(was) !== role)) {
    say('role', [role]);
  }
  const managed: readonly string[] = roleToolIds(role);
  const toolsOf = (config?: PositionConfig) =>
    resolveToolIds(config?.tools?.allowed);
  say(
    'tools',
    added(toolsOf(is), toolsOf(was)).filter(id => !managed.includes(id))
  );
  const commandsOf = (config?: PositionConfig) =>
    config?.tools?.execute_command?.allowed_commands ?? [];
  say('commands', added(commandsOf(is), commandsOf(was)));
  const languagesOf = (config: PositionConfig) =>
    config.tools?.execute_code?.languages ?? ['javascript', 'python', 'bash'];
  if (was !== undefined) {
    say('languages', added(languagesOf(is), languagesOf(was)));
  }
  // The office's own is named with the settings
  const networkOf = (config?: PositionConfig) =>
    config?.execution?.network ?? office.network;
  if (
    NETWORKS.indexOf(networkOf(is)) > NETWORKS.indexOf(networkOf(was)) ||
    (was === undefined && (is.execution?.network ?? 'none') !== 'none')
  ) {
    say('network', [networkOf(is)]);
  }
  const imagesOf = (config?: PositionConfig) =>
    [
      config?.execution?.image,
      config?.execution?.browser_image,
      ...(config?.checks ?? []).map(({ image }) => image),
    ].filter(image => image !== undefined);
  say('image', [...new Set(added(imagesOf(is), imagesOf(was)))]);
  const checksOf = (config?: PositionConfig) =>
    (config?.checks ?? []).map(({ command }) => command);
  say('checks that run', added(checksOf(is), checksOf(was)));
  // Only a position of now has any to lose
  say(
    'files in',
    added(
      was?.workspace?.forbidden_paths ?? [],
      is.workspace?.forbidden_paths ?? []
    )
  );
  const before = was?.workspace?.allowed_extensions;
  const extensions = is.workspace?.allowed_extensions;
  if (before !== undefined) {
    say(
      'files that end in',
      extensions === undefined
        ? ['anything']
        : added(extensions, before).map(one => (one === '' ? 'nothing' : one))
    );
  }
  return more;
}

/** `user`: the folder with the positions of now, if there is an office. */
export function reachOf(
  files: ReadonlyMap<string, string>,
  user: string | undefined,
  office: GlobalConfig['execution'],
  staging: string
): Reach {
  const seen = path.join(staging, 'seen-positions');
  const none = path.join(staging, 'no-positions');
  fs.mkdirSync(seen);
  for (const [name, text] of files) {
    if (!isOfficeFile(name) || path.dirname(name) !== 'positions') continue;
    fs.writeFileSync(path.join(seen, path.basename(name)), text);
  }
  const read = (folder: string) =>
    new TemplateRegistry({
      builtin: path.join(packageRoot(), 'positions'),
      user: folder,
    });
  const now = read(user ?? none);
  const positions: Reach['positions'] = [];
  let otherPositions = 0;
  for (const is of read(seen).list()) {
    const was = now.get(is.id);
    if (was !== undefined && canonicalJson(was) === canonicalJson(is)) continue;
    const more = moreThan(was, is, office);
    if (more.length === 0) otherPositions++;
    else positions.push({ id: is.id, isNew: was === undefined, more });
  }
  return { positions, otherPositions };
}

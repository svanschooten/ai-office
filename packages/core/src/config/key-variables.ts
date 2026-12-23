/**
 * Which variables of the daemon's environment a client may name for a key.
 * Any name would let it have any variable sent to a server of its own, so it
 * takes those listed in `config/api-key-variables.txt`, which no API can
 * change. A provider's or search service's own variable needs no listing for
 * that one. What is written by hand in the config files is not checked.
 */

import * as fs from 'fs';
import { ValidationError } from '../errors';
import { Logger } from '../logger';
import { SEARCH_SERVICES, type WebSearchSettings } from './web-search';

/** The names in the file, read now so an edit counts at once. */
function listedVariables(file: string | undefined): Set<string> {
  const names = new Set<string>();
  if (file === undefined) return names;
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT') return names;
    throw new ValidationError(
      'api_key_env',
      `config/api-key-variables.txt in the office's home folder can't be read (${code ?? String(error)}); the daemon's user must be able to`
    );
  }
  text.split('\n').forEach((line, index) => {
    const name = line.replace(/#.*/, '').trim();
    if (name === '') return;
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) names.add(name);
    // Not the line itself: it may be a NAME=value pasted with its value
    else
      Logger.warn('Ignored a line that is not a variable name', {
        file,
        line: index + 1,
      });
  });
  return names;
}

/**
 * Refuse a variable that may not be sent to `target`. It says nothing of
 * whether the variable is set.
 */
export function checkKeyVariable(
  name: string,
  target: string,
  own: boolean,
  file: string | undefined
): void {
  if (own || listedVariables(file).has(name)) return;
  throw new ValidationError(
    'api_key_env',
    `${name} may not be sent to ${target} unless listed: add it on its own line to config/api-key-variables.txt in the office's home folder, on the daemon's machine, then try again`
  );
}

/** The same for `web.search`, when a change names a variable or moves it. */
export function checkSearchKeyVariable(
  before: WebSearchSettings,
  after: WebSearchSettings,
  file: string | undefined
): void {
  const { service, api_key_env: name } = after;
  const moved = service !== undefined && service !== before.service;
  if (name === undefined || (name === before.api_key_env && !moved)) return;
  const preset = service === undefined ? undefined : SEARCH_SERVICES[service];
  checkKeyVariable(
    name,
    preset?.name ?? 'a search service',
    preset?.env === name,
    file
  );
}

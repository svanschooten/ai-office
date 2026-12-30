/**
 * The files of the office that go in a backup (ADR-037): a list of what goes
 * in, as anything else in the folder may hold a key. The settings go in
 * without the keys, and without their comments, where an old one can be left.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import type { OfficePaths } from '@svanschooten/ai-office-core/config';
import { ConflictError } from '@svanschooten/ai-office-core/errors';
import { yamlProblem } from '@svanschooten/ai-office-core/config/yaml-edit';

/** The folders of which these files go in, by the folder's name in the backup. */
const foldersOf = (paths: OfficePaths) =>
  [
    ['positions', paths.positionsDir, /\.ya?ml$/],
    ['playbooks', paths.playbooksDir, /\.md$/],
    ['templates/messages', path.join(paths.home, 'templates/messages'), /./],
    // Only the results: what the workers made is in folders beside them
    ['benchmarks', path.join(paths.home, 'benchmarks'), /\.json$/],
  ] as const;

export interface OfficeFiles {
  /** Their text, by their name in the backup. */
  files: Map<string, string>;
  /** Where a key was taken out, such as `backends.openai.api_key`. */
  withoutKeys: string[];
}

export function officeFiles(paths: OfficePaths): OfficeFiles {
  const files = new Map<string, string>();
  const withoutKeys: string[] = [];
  const settings = { config: paths.configFile, backends: paths.backendsFile };
  for (const [name, file] of Object.entries(settings)) {
    const text = read(file);
    if (text === undefined) continue;
    files.set(`config/${name}.yaml`, withoutKeysIn(file, text, withoutKeys));
  }
  const names = read(paths.namesFile);
  if (names !== undefined) files.set('config/names.txt', names);
  const variables = read(paths.keyVariablesFile);
  if (variables !== undefined) {
    files.set('config/api-key-variables.txt', variables);
  }
  for (const [name, folder, wanted] of foldersOf(paths)) {
    for (const file of filesIn(folder, wanted)) {
      files.set(
        `${name}/${file}`,
        fs.readFileSync(path.join(folder, file), 'utf8')
      );
    }
  }
  return { files, withoutKeys };
}

function read(file: string): string | undefined {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
}

/** Of the folder itself. A link may lead anywhere, so none is followed. */
function filesIn(folder: string, wanted: RegExp): string[] {
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
    .map(entry => entry.name)
    .filter(name => wanted.test(name))
    .sort();
}

function withoutKeysIn(file: string, text: string, found: string[]): string {
  let data: unknown;
  try {
    data = yaml.parse(text);
  } catch (error) {
    // Which part is a key can't be told
    throw new ConflictError(
      `${file} can't go in a backup, as it is not valid YAML. ${yamlProblem(error)}`
    );
  }
  return yaml.stringify(strip(data, [], found));
}

function strip(value: unknown, at: string[], found: string[]): unknown {
  if (typeof value === 'string') {
    const url = withoutSecrets(value);
    if (url !== value) found.push(at.join('.'));
    return url;
  }
  if (Array.isArray(value)) {
    return value.map((each, i) => strip(each, [...at, String(i)], found));
  }
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, child]) => {
      const place = [...at, key];
      // What code gets in its environment may be a key
      const secret = key === 'api_key' || at.join('.') === 'execution.env';
      if (secret && child !== null && child !== '') {
        found.push(place.join('.'));
        return [];
      }
      return [[key, strip(child, place, found)]];
    })
  );
}

/** An address without a name and password, and without what follows `?`. */
function withoutSecrets(text: string): string {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || !URL.canParse(text)) {
    return text;
  }
  const url = new URL(text);
  if (url.username + url.password + url.search === '') return text;
  url.username = '';
  url.password = '';
  url.search = '';
  return url.href;
}

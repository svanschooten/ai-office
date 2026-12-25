/**
 * Embedding models the user puts in the home's `models/` folder, which no
 * project can reach: the daemon loads a model outside the sandbox, so a
 * folder workers can write to is never offered.
 */
import * as fs from 'fs';
import * as path from 'path';

export const modelsFolder = (home: string) => path.join(home, 'models');

/** As `embedding_model` names a folder there, whatever home it is. */
const PREFIX = '~/.ai-office/models/';

const folders = (at: string): string[] => {
  try {
    return fs
      .readdirSync(at, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(entry => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
};

/**
 * The models there, as `embedding_model` takes them: `models/<name>` or
 * `models/<owner>/<name>`, each a folder with a `config.json`. A link is not
 * followed, as it may lead to where workers can write.
 */
export function localModels(home: string): string[] {
  const root = modelsFolder(home);
  const isModel = (name: string) =>
    fs
      .lstatSync(path.join(root, name, 'config.json'), {
        throwIfNoEntry: false,
      })
      ?.isFile() === true;
  return folders(root)
    .flatMap(name =>
      isModel(name)
        ? [name]
        : folders(path.join(root, name))
            .map(model => `${name}/${model}`)
            .filter(isModel)
    )
    .map(name => `${PREFIX}${name}`);
}

/**
 * An office made before 0.9.0 keeps what it did (ADR-040). Until then every
 * position that comes with the office, and the CEO, named LM Studio; they name
 * nothing now. `kept_models` in `config.yaml` holds what they ran on. A new
 * office has it empty; a file without it is from before.
 */
import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../logger';
import { errorMessage } from '../errors';
import type { ModelRef } from './model-choice';
import type { GlobalConfig } from './index';
import { parseYamlDocument, readYamlSource, writeFileAtomic } from './yaml-edit';

/** What came with the office up to 0.8.0. */
export const MODEL_BEFORE_0_9: ModelRef = {
  backend: 'lmstudio',
  model: 'qwen3.5-4b',
};

/**
 * Fill `kept_models` of an office from before, in `global`, and with `write`
 * in `config.yaml` too.
 */
export function keepModels(
  global: GlobalConfig,
  files: { configFile: string; positionsDir: string },
  write: boolean
): void {
  if (global.kept_models !== undefined) return;
  // A CEO with its own file names its model there
  const ownCeo = fs.existsSync(path.join(files.positionsDir, 'ceo.yaml'));
  const kept = {
    ...(ownCeo ? {} : { ceo: { ...MODEL_BEFORE_0_9 } }),
    positions: { ...MODEL_BEFORE_0_9 },
  };
  global.kept_models = kept;
  if (!write) return;
  try {
    const doc = parseYamlDocument(
      readYamlSource(files.configFile),
      files.configFile
    );
    const node = doc.createNode(kept);
    const pair = doc.createPair('kept_models', node);
    (pair.key as { commentBefore?: string }).commentBefore =
      ' Added by the upgrade to 0.9.0: what the CEO and the positions that\n' +
      ' come with the office ran on. Without `positions` they follow the CEO.';
    doc.add(pair);
    writeFileAtomic(
      files.configFile,
      doc.toString(),
      fs.statSync(files.configFile).mode & 0o777
    );
    Logger.info('Kept the models of this office in config.yaml');
  } catch (error) {
    Logger.warn('Could not write kept_models to config.yaml', {
      error: errorMessage(error),
    });
  }
}

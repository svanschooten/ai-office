/**
 * Configuration loader for AI.Office
 *
 * Loads and validates YAML configuration files using Zod schemas.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { z } from 'zod';
import {
  BackendSchema,
  BackendsConfigSchema,
  PositionSchema,
  CEOPositionSchema,
  WorkerSchema,
  TeamSchema,
  GlobalConfigSchema,
} from './schemas';
import { ConfigurationError } from '../errors';
import { canonicalJson } from '../events';
import {
  documentData,
  mergeIntoDocument,
  parseYamlDocument,
  readYamlSource,
  replaceInDocument,
  writeFileAtomic,
} from './yaml-edit';

/**
 * A backend as it goes in the file: a default the schema filled in is left
 * out unless the file names that field already.
 */
function asFile(
  backend: Record<string, unknown>,
  inFile: unknown
): Record<string, unknown> {
  const written =
    typeof inFile === 'object' && inFile !== null
      ? (inFile as Record<string, unknown>)
      : {};
  const given = { type: backend['type'] };
  const defaults = BackendSchema.safeParse(given);
  if (!defaults.success) return backend;
  const filled = defaults.data as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(backend).filter(
      ([key, value]) =>
        key in written ||
        // `type` is what the defaults were looked up with, not a default
        key in given ||
        !(key in filled) ||
        canonicalJson(value) !== canonicalJson(filled[key])
    )
  );
}

/**
 * Load and validate a YAML configuration file
 * @param filePath Path to the YAML file
 * @param schema Zod schema to validate against
 * @returns Validated configuration object
 */
export function loadConfig<T extends z.ZodTypeAny>(
  filePath: string,
  schema: T
): z.infer<T> {
  try {
    /**
     * Check if file exists
     */
    if (!fs.existsSync(filePath)) {
      throw new ConfigurationError(`Configuration file not found: ${filePath}`);
    }

    /**
     * Read file content
     */
    const fileContent = fs.readFileSync(filePath, 'utf8');

    /**
     * Parse YAML
     */
    const parsed = yaml.parse(fileContent);

    /**
     * Validate against schema
     */
    const result = schema.safeParse(parsed);

    if (!result.success) {
      const errorMessage = formatZodErrors(result.error);
      throw new ConfigurationError(
        `Invalid configuration in ${filePath}\n${errorMessage}`
      );
    }

    return result.data;
  } catch (error) {
    if (error instanceof ConfigurationError) {
      throw error;
    }

    throw new ConfigurationError(
      `Failed to load configuration from ${filePath}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/**
 * Format Zod validation errors into a human-readable string
 * @param error ZodError object
 * @returns Formatted error message
 */
function formatZodErrors(error: z.ZodError): string {
  return error.issues
    .map(e => {
      const path = e.path.join('.');
      return `Field: ${path}\nExpected: ${e.message}`;
    })
    .join('\n\n');
}

/**
 * Load backends configuration
 * @param filePath Path to backends.yaml
 * @returns Validated backends configuration
 */
export function loadBackendsConfig(filePath: string) {
  return loadConfig(filePath, BackendsConfigSchema);
}

/**
 * Save backends configuration, changing only the backends that changed: the
 * file's comments and the backends left alone stay as they were.
 * @param filePath Path to backends.yaml
 * @param config Backends configuration to save
 */
export function saveBackendsConfig(
  filePath: string,
  config: z.infer<typeof BackendsConfigSchema>
) {
  const doc = parseYamlDocument(readYamlSource(filePath), filePath);
  const { backends, ...rest } = config;
  for (const key of Object.keys(documentData(doc))) {
    if (key !== 'backends' && !(key in rest)) doc.delete(key);
  }
  mergeIntoDocument(doc, rest);
  if (!yaml.isMap(doc.get('backends', true))) {
    doc.set('backends', doc.createNode({}));
  }
  const saved = documentData(doc)['backends'] as
    Record<string, unknown> | undefined;
  for (const id of Object.keys(saved ?? {})) {
    if (!(id in backends)) doc.deleteIn(['backends', id]);
  }
  for (const [id, backend] of Object.entries(backends)) {
    const inFile = saved?.[id];
    const entry = asFile(backend, inFile);
    // Unchanged once defaults are filled in: the entry stays as written
    const parsed = BackendSchema.safeParse(inFile);
    if (parsed.success && canonicalJson(parsed.data) === canonicalJson(backend))
      continue;
    if (yaml.isMap(doc.getIn(['backends', id], true))) {
      replaceInDocument(doc, entry, ['backends', id]);
    } else {
      doc.setIn(['backends', id], entry);
    }
  }
  // The file can hold literal API keys: keep it private to the owner. A new
  // 0600 file is renamed over the old one, so the content is never readable
  // under the old file's permissions, and a crash can't truncate it.
  writeFileAtomic(filePath, doc.toString(), 0o600);
}

/**
 * Load position template
 * @param filePath Path to position YAML file
 * @returns Validated position configuration
 */
export function loadPositionConfig(filePath: string) {
  return loadConfig(filePath, PositionSchema);
}

/**
 * Load CEO position configuration
 * @param filePath Path to ceo.yaml
 * @returns Validated CEO position configuration
 */
export function loadCEOConfig(filePath: string) {
  return loadConfig(filePath, CEOPositionSchema);
}

/**
 * Ensure the CEO configuration is present and valid
 * @param positionsDir Directory where position YAML files are stored
 * @returns Validated CEO position configuration
 * @throws ConfigurationError if CEO config is missing or invalid
 */
export function ensureCEOConfig(positionsDir: string) {
  const ceoPath = path.join(positionsDir, 'ceo.yaml');
  return loadCEOConfig(ceoPath);
}

/**
 * Load worker instance configuration
 * @param filePath Path to worker config.yaml
 * @returns Validated worker configuration
 */
export function loadWorkerConfig(filePath: string) {
  return loadConfig(filePath, WorkerSchema);
}

/**
 * Load team configuration
 * @param filePath Path to team YAML file
 * @returns Validated team configuration
 */
export function loadTeamConfig(filePath: string) {
  return loadConfig(filePath, TeamSchema);
}

/**
 * Load global configuration
 * @param filePath Path to config.yaml
 * @returns Validated global configuration
 */
export function loadGlobalConfig(filePath: string) {
  return loadConfig(filePath, GlobalConfigSchema);
}

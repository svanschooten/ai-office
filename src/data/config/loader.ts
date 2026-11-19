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
  BackendsConfigSchema,
  PositionSchema,
  CEOPositionSchema,
  WorkerSchema,
  TeamSchema,
  GlobalConfigSchema,
} from './schemas';
import { ConfigurationError } from '../../shared/errors';
import { Logger } from '../../shared/logger';
import { validatePositionTools } from '../../tools/validation';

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
 * Save backends configuration
 * @param filePath Path to backends.yaml
 * @param config Backends configuration to save
 */
export function saveBackendsConfig(
  filePath: string,
  config: z.infer<typeof BackendsConfigSchema>
) {
  const content = yaml.stringify(config);
  // The file can hold literal API keys: keep it private to the owner. Write a
  // new 0600 file and rename it over the old one, so the content is never
  // readable under the old file's permissions, and a crash can't truncate it.
  const tmp = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`
  );
  try {
    fs.writeFileSync(tmp, content, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    fs.chmodSync(tmp, 0o600); // in case the umask stripped bits we asked for
    fs.renameSync(tmp, filePath);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

/**
 * Load position template
 * @param filePath Path to position YAML file
 * @returns Validated position configuration
 */
export function loadPositionConfig(filePath: string) {
  return loadConfig(filePath, PositionSchema);
}

export interface PositionValidationResult {
  file: string;
  ok: boolean;
  error?: string;
}

/**
 * Validate position templates the way a spawn would: the schema, then the tool
 * allowlist and per-tool settings. `ceo.yaml` is checked against the CEO schema.
 */
export function validatePositionFiles(
  files: readonly string[]
): PositionValidationResult[] {
  return files.map(file => {
    try {
      if (path.basename(file) === 'ceo.yaml') {
        loadCEOConfig(file);
      } else {
        validatePositionTools(loadPositionConfig(file).tools);
      }
      return { file, ok: true };
    } catch (error) {
      return {
        file,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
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

/**
 * List all available position IDs and their basic info
 * @param positionsDir Directory where position YAML files are stored
 * @returns Array of position configurations
 */
export function listAvailablePositions(positionsDir: string) {
  if (!fs.existsSync(positionsDir)) {
    return [];
  }

  const files = fs.readdirSync(positionsDir);
  const positions = [];

  for (const file of files) {
    if (file.endsWith('.yaml') && file !== 'ceo.yaml') {
      try {
        const position = loadPositionConfig(path.join(positionsDir, file));
        positions.push(position);
      } catch (error) {
        // Skip invalid position files, but say so: a typo must not make a
        // position disappear silently
        Logger.warn(`Skipping invalid position template ${file}`, {
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
    }
  }

  return positions;
}

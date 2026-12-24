/** Checking one position template, from its YAML text. */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { PositionSchema } from './schemas';
import type { PositionConfig } from './positions';
import { ConfigurationError } from '../errors';
import { loadCEOConfig } from './loader';
import { roleOf } from '../roles';
import { validatePositionTools } from '../position-tools';
import { templateVariables } from '../template-renderer';
import { checkMessageTemplate } from './message-templates';

/** Variables every worker prompt gets from the office. */
export const BUILTIN_VARIABLES = ['name', 'id', 'team', 'project'] as const;

/** Runs a check of one field, and says which one if it fails. */
function at<T>(path: string, check: () => T): T {
  try {
    return check();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ConfigurationError(message, [{ path, message }]);
  }
}

/**
 * Parse and validate a template: the schema, the tool allowlist and tool
 * settings, and a prompt that is a valid Mustache template.
 */
export function parseTemplate(source: string): {
  config: PositionConfig;
  warnings: string[];
} {
  let parsed: unknown;
  try {
    parsed = yaml.parse(source);
  } catch (error) {
    throw new ConfigurationError(
      `Not valid YAML: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  const result = PositionSchema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues.map(i => ({
      path: i.path.join('.') || 'template',
      message: i.message,
    }));
    throw new ConfigurationError(
      details.map(d => `${d.path}: ${d.message}`).join('; '),
      details
    );
  }
  const config = result.data;
  at('tools.allowed', () =>
    validatePositionTools(config.tools, roleOf(config))
  );
  const known = new Set<string>([
    ...BUILTIN_VARIABLES,
    ...(config.variables ?? []).map(v => v.name),
  ]);
  for (const [name, message] of Object.entries(config.messages ?? {})) {
    at(`messages.${name}`, () => checkMessageTemplate(name, message));
  }
  const warnings = at('system_prompt', () =>
    templateVariables(config.system_prompt)
  )
    .filter(name => !known.has(name))
    .map(
      name =>
        `system_prompt uses {{${name}}}, which is not a declared variable; it renders as nothing`
    );
  return { config, warnings };
}

export interface PositionValidationResult {
  file: string;
  ok: boolean;
  error?: string;
  warnings?: string[];
}

/**
 * Validate position templates the way the office would load them. `ceo.yaml`
 * is checked against the CEO schema.
 */
export function validatePositionFiles(
  files: readonly string[]
): PositionValidationResult[] {
  return files.map(file => {
    try {
      if (path.basename(file) === 'ceo.yaml') {
        loadCEOConfig(file);
        return { file, ok: true };
      }
      const { warnings } = parseTemplate(fs.readFileSync(file, 'utf8'));
      return warnings.length > 0
        ? { file, ok: true, warnings }
        : { file, ok: true };
    } catch (error) {
      return {
        file,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

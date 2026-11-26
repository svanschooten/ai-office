/** Checking one position template, from its YAML text. */

import * as fs from 'fs';
import * as path from 'path';
import Mustache from 'mustache';
import * as yaml from 'yaml';
import { PositionSchema } from './schemas';
import type { PositionConfig } from './positions';
import { ConfigurationError } from '../core/errors';
import { loadCEOConfig } from './loader';
import { roleOf } from '../core/roles';
import { validatePositionTools } from '../core/position-tools';

/** Variables every worker prompt gets from the office. */
export const BUILTIN_VARIABLES = ['name', 'id', 'team', 'project'] as const;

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
    throw new ConfigurationError(
      result.error.issues
        .map(i => `${i.path.join('.') || 'template'}: ${i.message}`)
        .join('; ')
    );
  }
  const config = result.data;
  validatePositionTools(config.tools, roleOf(config));
  const known = new Set<string>([
    ...BUILTIN_VARIABLES,
    ...(config.variables ?? []).map(v => v.name),
  ]);
  const warnings = promptVariables(config.system_prompt)
    .filter(name => !known.has(name))
    .map(
      name =>
        `system_prompt uses {{${name}}}, which is not a declared variable; it renders as nothing`
    );
  return { config, warnings };
}

type Token = [string, string, number, number, Token[]?, ...unknown[]];

/** The variable names a Mustache template reads. */
export function promptVariables(template: string): string[] {
  const names = new Set<string>();
  const walk = (tokens: Token[], inSection: boolean) => {
    for (const [type, value, , , children] of tokens) {
      // Names inside a section may belong to the section's items
      if (['name', '&', '#', '^'].includes(type) && !inSection) {
        if (value !== '.') names.add(value.split('.')[0]!);
      }
      if (Array.isArray(children)) {
        walk(children, inSection || type === '#');
      }
    }
  };
  try {
    walk(Mustache.parse(template) as Token[], false);
  } catch (error) {
    throw new ConfigurationError(
      `system_prompt is not a valid template: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  return Array.from(names);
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

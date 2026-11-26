/**
 * Position tool validation. Depends only on the catalog and config loading,
 * so the CLI can use it without importing the tool implementations.
 */

import * as path from 'path';
import {
  ALWAYS_GRANTED_TOOL_IDS,
  ToolId,
  isToolId,
  roleToolIds,
} from '../core/tool-catalog';
import { PositionRole, roleOf } from '../core/roles';
import type { Language } from './builtin/codeTools';
import { loadCEOConfig, loadPositionConfig } from '../config/loader';

/** Per-tool settings from the position's `tools` block. */
export interface ToolSettings {
  execute_code?:
    | {
        languages?: Language[] | undefined;
        timeout?: number | undefined;
      }
    | undefined;
  execute_command?:
    | {
        allowed_commands?: string[] | undefined;
        timeout?: number | undefined;
      }
    | undefined;
}

export class UnknownToolError extends Error {
  constructor(public readonly toolIds: string[]) {
    super(
      `Unknown tool${toolIds.length > 1 ? 's' : ''} in position: ${toolIds.join(', ')}`
    );
    this.name = 'UnknownToolError';
  }
}

export class ToolConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolConfigError';
  }
}

/**
 * The tool IDs a position is granted: its `tools.allowed` list plus the
 * always-granted communication tools. Throws on unknown IDs.
 */
export function resolveToolIds(
  allowed: readonly string[] | undefined
): ToolId[] {
  const requested = allowed ?? [];
  const unknown = requested.filter(id => !isToolId(id));
  if (unknown.length > 0) throw new UnknownToolError(unknown);
  return Array.from(
    new Set<ToolId>([...ALWAYS_GRANTED_TOOL_IDS, ...(requested as ToolId[])])
  );
}

/**
 * Check a position's tools block without building anything: unknown tool IDs,
 * another role's tools and per-tool settings the runtime can't honour all
 * throw. Returns the granted tool IDs, with those of the position's role.
 */
export function validatePositionTools(
  tools:
    ({ allowed?: readonly string[] | undefined } & ToolSettings) | undefined,
  role: PositionRole = 'worker'
): ToolId[] {
  const own = roleToolIds(role);
  const foreign = (tools?.allowed ?? []).filter(
    id =>
      isToolId(id) &&
      !own.includes(id) &&
      roleToolIds('project_manager').includes(id)
  );
  if (foreign.length > 0) {
    throw new ToolConfigError(
      `Only a project_manager position may use ${foreign.join(', ')}`
    );
  }
  const ids = Array.from(new Set([...resolveToolIds(tools?.allowed), ...own]));
  const languages = tools?.execute_code?.languages;
  if (ids.includes('execute_code') && languages?.length === 0) {
    throw new ToolConfigError(
      'execute_code.languages is empty; list at least one language or drop execute_code from tools.allowed'
    );
  }
  return ids;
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
        const position = loadPositionConfig(file);
        validatePositionTools(position.tools, roleOf(position));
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

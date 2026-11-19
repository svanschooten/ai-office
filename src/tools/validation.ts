/**
 * Position tool validation. Depends only on the catalog so config loading and
 * the CLI can use it without importing the tool implementations.
 */

import { ALWAYS_GRANTED_TOOL_IDS, ToolId, isToolId } from './catalog';
import type { Language } from '../worker/tools/codeTools';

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
 * Check a position's tools block without building anything: unknown tool IDs
 * and per-tool settings the runtime can't honour both throw. Returns the
 * granted tool IDs.
 */
export function validatePositionTools(
  tools:
    ({ allowed?: readonly string[] | undefined } & ToolSettings) | undefined
): ToolId[] {
  const ids = resolveToolIds(tools?.allowed);
  const languages = tools?.execute_code?.languages;
  if (ids.includes('execute_code') && languages?.length === 0) {
    throw new ToolConfigError(
      'execute_code.languages is empty; list at least one language or drop execute_code from tools.allowed'
    );
  }
  return ids;
}

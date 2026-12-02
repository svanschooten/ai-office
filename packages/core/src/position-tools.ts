/**
 * Position tool validation. Depends only on the catalog, so templates can be
 * checked without importing the tool implementations.
 */

import {
  ALWAYS_GRANTED_TOOL_IDS,
  ToolId,
  isToolId,
  roleToolIds,
} from './tool-catalog';
import { POSITION_ROLES, PositionRole } from './roles';

/** Per-tool settings from the position's `tools` block. */
export interface ToolSettings {
  execute_code?:
    | {
        languages?: ('javascript' | 'python' | 'bash')[] | undefined;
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
  for (const other of POSITION_ROLES.filter(r => r !== role)) {
    const granted: readonly string[] = roleToolIds(other);
    const foreign = (tools?.allowed ?? []).filter(id => granted.includes(id));
    if (foreign.length > 0) {
      throw new ToolConfigError(
        `Only a ${other} position may use ${foreign.join(', ')}`
      );
    }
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

import { createTool } from '@mastra/core/tools';
import {
  ALWAYS_GRANTED_TOOL_IDS,
  TOOL_CATALOG,
  ToolId,
  isToolId,
} from './catalog';
import { FsPolicy } from './fs-guard';
import {
  createListFilesTool,
  createProjectDocTool,
  createReadFileTool,
  createWriteFileTool,
} from '../worker/tools/fileTools';
import { createSearchWikiTool } from '../worker/tools/wikiTools';
import {
  createWebBrowseTool,
  createWebSearchTool,
} from '../worker/tools/webTools';
import { createExecuteCodeTool } from '../worker/tools/codeTools';
import { createExecuteCommandTool } from '../worker/tools/shellTools';

export type WorkerTool = ReturnType<typeof createTool>;

/** Per-tool settings from the position's `tools` block. */
export interface ToolSettings {
  execute_code?: { timeout?: number | undefined } | undefined;
  execute_command?:
    | {
        allowed_commands?: string[] | undefined;
        timeout?: number | undefined;
      }
    | undefined;
}

/** Tools that need the running worker (messaging); built by the worker. */
export type WorkerBoundToolId =
  'ask_worker' | 'notify_worker' | 'respond' | 'submit_plan' | 'ask_user';

export interface ToolContext {
  rootDirectory: string;
  fsPolicy: FsPolicy;
  settings: ToolSettings;
  workerTools: Record<WorkerBoundToolId, () => WorkerTool>;
}

type ToolFactory = (ctx: ToolContext) => WorkerTool;

export const TOOL_FACTORIES: Record<ToolId, ToolFactory> = {
  read_file: ctx => createReadFileTool(ctx.rootDirectory, ctx.fsPolicy),
  write_file: ctx => createWriteFileTool(ctx.rootDirectory, ctx.fsPolicy),
  list_files: ctx => createListFilesTool(ctx.rootDirectory, ctx.fsPolicy),
  search_wiki: ctx => createSearchWikiTool(ctx.rootDirectory),
  manage_project_doc: ctx => createProjectDocTool(ctx.rootDirectory),
  web_search: () => createWebSearchTool(),
  web_browse: () => createWebBrowseTool(),
  execute_code: ctx =>
    createExecuteCodeTool(
      ['path', 'util', 'os', 'crypto'],
      ctx.settings.execute_code?.timeout
    ),
  execute_command: ctx =>
    createExecuteCommandTool(
      ctx.settings.execute_command?.allowed_commands,
      ctx.settings.execute_command?.timeout,
      ctx.rootDirectory
    ),
  ask_user: ctx => ctx.workerTools.ask_user(),
  ask_worker: ctx => ctx.workerTools.ask_worker(),
  submit_plan: ctx => ctx.workerTools.submit_plan(),
  notify_worker: ctx => ctx.workerTools.notify_worker(),
  respond: ctx => ctx.workerTools.respond(),
};

export class UnknownToolError extends Error {
  constructor(public readonly toolIds: string[]) {
    super(
      `Unknown tool${toolIds.length > 1 ? 's' : ''} in position: ${toolIds.join(', ')}`
    );
    this.name = 'UnknownToolError';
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

/** Build exactly the tools a position is allowed to use. */
export function buildTools(
  allowed: readonly string[] | undefined,
  ctx: ToolContext
): Record<string, WorkerTool> {
  const tools: Record<string, WorkerTool> = {};
  for (const id of resolveToolIds(allowed)) {
    tools[id] = TOOL_FACTORIES[id](ctx);
  }
  return tools;
}

export const REGISTERED_TOOL_IDS: readonly string[] =
  Object.keys(TOOL_FACTORIES);
export const CATALOG_TOOL_IDS: readonly string[] = TOOL_CATALOG.map(t => t.id);

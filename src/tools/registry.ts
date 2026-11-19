import { createTool } from '@mastra/core/tools';
import { TOOL_CATALOG, ToolId } from './catalog';
import { ToolSettings } from './validation';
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

/** Built-in modules `execute_code` may `require` unless a position says otherwise. */
export const DEFAULT_CODE_MODULES = ['path', 'util', 'os', 'crypto'];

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
      ctx.settings.execute_code?.allowed_modules ?? DEFAULT_CODE_MODULES,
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

export {
  SUPPORTED_CODE_RUNTIMES,
  ToolConfigError,
  UnknownToolError,
  resolveToolIds,
  validatePositionTools,
} from './validation';
export type { ToolSettings } from './validation';

/** Build exactly the given tools (from `validatePositionTools`). */
export function buildTools(
  toolIds: readonly ToolId[],
  ctx: ToolContext
): Record<string, WorkerTool> {
  const tools: Record<string, WorkerTool> = {};
  for (const id of toolIds) {
    tools[id] = TOOL_FACTORIES[id](ctx);
  }
  return tools;
}

export const REGISTERED_TOOL_IDS: readonly string[] =
  Object.keys(TOOL_FACTORIES);
export const CATALOG_TOOL_IDS: readonly string[] = TOOL_CATALOG.map(t => t.id);

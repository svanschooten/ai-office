import { createTool } from '@mastra/core/tools';
import {
  TOOL_CATALOG,
  ToolId,
} from '@svanschooten/ai-office-core/tool-catalog';
import { ToolSettings } from '@svanschooten/ai-office-core/position-tools';
import { FsPolicy } from '@svanschooten/ai-office-core/fs-guard';
import { WebPolicy } from './web-guard';
import type { WebSearcher } from './web-search';
import {
  createListFilesTool,
  createProjectDocTool,
  createReadFileTool,
  type ImageViewer,
  createWriteFileTool,
} from './builtin/fileTools';
import { createSearchWikiTool } from './builtin/wikiTools';
import { createWebBrowseTool, createWebSearchTool } from './builtin/webTools';
import {
  ExecutionToolOptions,
  createExecuteCodeTool,
} from './builtin/codeTools';
import { createExecuteCommandTool } from './builtin/shellTools';
import { createScreenshotTool } from './builtin/screenshotTool';

import type { Embedder } from '../runtime/embedding-service';
import type { DocSearch } from './builtin/wikiTools';

export type WorkerTool = ReturnType<typeof createTool>;

/** Tools that need the running worker (messaging); built by the worker. */
export type WorkerBoundToolId =
  | 'ask_worker'
  | 'notify_worker'
  | 'respond'
  | 'mark_handled'
  | 'write_note'
  | 'read_playbook'
  | 'submit_plan'
  | 'ask_user'
  | 'report_status'
  | 'escalate'
  | 'request_staff'
  | 'project_complete'
  | 'checkpoint_propose'
  | 'checkpoint_place'
  | 'task_create'
  | 'task_assign'
  | 'task_update'
  | 'task_list'
  | 'task_list_mine'
  | 'task_start'
  | 'task_block'
  | 'task_submit';

/** The sandbox that execution tools run in. */
export type ExecutionContext = Pick<
  ExecutionToolOptions,
  'runner' | 'image' | 'network'
> & {
  /** The image for `take_screenshot`, which has a browser. */
  browserImage?: string | undefined;
};

/** Tools that run code and need a sandbox runner. */
export const EXECUTION_TOOL_IDS: readonly ToolId[] = TOOL_CATALOG.filter(
  tool => tool.category === 'execution'
).map(tool => tool.id);

/** Tools that go to the web by themselves. */
export const WEB_TOOL_IDS: readonly ToolId[] = ['web_search', 'web_browse'];

export interface ToolContext {
  /** The worker's id, for what it makes in the folder it shares. */
  workerId?: string | undefined;
  rootDirectory: string;
  fsPolicy: FsPolicy;
  /** Sandbox for execution tools. Without it they can't be built. */
  execution?: ExecutionContext | undefined;
  /** Whether the worker can be shown images; without it, it can't. */
  images?: ImageViewer | undefined;
  /** Web access policy; defaults to public internet only. */
  web?: WebPolicy | undefined;
  /** What `web_search` asks; without it the tool says it isn't set up. */
  search?: WebSearcher | undefined;
  settings: ToolSettings;
  /** Embeddings and the document index for wiki search. */
  embeddings: Embedder;
  docs: DocSearch;
  workerTools: Record<WorkerBoundToolId, () => WorkerTool>;
}

type ToolFactory = (ctx: ToolContext) => WorkerTool;

const DEFAULT_EXECUTION_TIMEOUT_MS = 60_000;

/** Options for an execution tool; throws when there is no sandbox. */
function executionOptions(
  ctx: ToolContext,
  toolId: ToolId,
  timeout: number | undefined
): ExecutionToolOptions {
  if (ctx.execution === undefined) {
    throw new Error(`${toolId} needs a sandbox runner`);
  }
  const { runner, image, network } = ctx.execution;
  return {
    runner,
    image,
    network,
    workspace: ctx.rootDirectory,
    timeoutMs: timeout ?? DEFAULT_EXECUTION_TIMEOUT_MS,
    forbiddenPaths: ctx.fsPolicy.forbiddenPaths,
  };
}

export const TOOL_FACTORIES: Record<ToolId, ToolFactory> = {
  read_file: ctx =>
    createReadFileTool(ctx.rootDirectory, ctx.fsPolicy, ctx.images),
  write_file: ctx => createWriteFileTool(ctx.rootDirectory, ctx.fsPolicy),
  list_files: ctx => createListFilesTool(ctx.rootDirectory, ctx.fsPolicy),
  search_wiki: ctx =>
    createSearchWikiTool(
      ctx.rootDirectory,
      ctx.embeddings,
      ctx.docs,
      ctx.fsPolicy.forbiddenPaths
    ),
  manage_project_doc: ctx => createProjectDocTool(ctx.rootDirectory),
  web_search: ctx => createWebSearchTool(ctx.search),
  web_browse: ctx => createWebBrowseTool(ctx.web),
  execute_code: ctx =>
    createExecuteCodeTool(
      executionOptions(ctx, 'execute_code', ctx.settings.execute_code?.timeout),
      ctx.settings.execute_code?.languages
    ),
  execute_command: ctx =>
    createExecuteCommandTool(
      executionOptions(
        ctx,
        'execute_command',
        ctx.settings.execute_command?.timeout
      ),
      ctx.settings.execute_command?.allowed_commands
    ),
  take_screenshot: ctx =>
    createScreenshotTool(
      {
        ...executionOptions(ctx, 'take_screenshot', undefined),
        image: ctx.execution?.browserImage,
      },
      ctx.fsPolicy,
      ctx.images,
      ctx.workerId
    ),
  ask_user: ctx => ctx.workerTools.ask_user(),
  ask_worker: ctx => ctx.workerTools.ask_worker(),
  read_playbook: ctx => ctx.workerTools.read_playbook(),
  submit_plan: ctx => ctx.workerTools.submit_plan(),
  notify_worker: ctx => ctx.workerTools.notify_worker(),
  respond: ctx => ctx.workerTools.respond(),
  mark_handled: ctx => ctx.workerTools.mark_handled(),
  write_note: ctx => ctx.workerTools.write_note(),
  report_status: ctx => ctx.workerTools.report_status(),
  escalate: ctx => ctx.workerTools.escalate(),
  request_staff: ctx => ctx.workerTools.request_staff(),
  project_complete: ctx => ctx.workerTools.project_complete(),
  checkpoint_propose: ctx => ctx.workerTools.checkpoint_propose(),
  checkpoint_place: ctx => ctx.workerTools.checkpoint_place(),
  task_create: ctx => ctx.workerTools.task_create(),
  task_assign: ctx => ctx.workerTools.task_assign(),
  task_update: ctx => ctx.workerTools.task_update(),
  task_list: ctx => ctx.workerTools.task_list(),
  task_list_mine: ctx => ctx.workerTools.task_list_mine(),
  task_start: ctx => ctx.workerTools.task_start(),
  task_block: ctx => ctx.workerTools.task_block(),
  task_submit: ctx => ctx.workerTools.task_submit(),
};

export {
  ToolConfigError,
  UnknownToolError,
  resolveToolIds,
  validatePositionTools,
} from '@svanschooten/ai-office-core/position-tools';
export type { ToolSettings } from '@svanschooten/ai-office-core/position-tools';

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

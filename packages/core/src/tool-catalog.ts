/**
 * Single list of worker tool IDs. The position schema and the tool registry
 * both derive from it, so a template can never name a tool that does not exist.
 */

import type { PositionRole } from './roles';

export type ToolCategory =
  | 'filesystem'
  | 'knowledge'
  | 'web'
  | 'execution'
  | 'communication'
  | 'project';

export type ToolRisk = 'low' | 'medium' | 'high';

/**
 * Where a tool's result comes from (ADR-024). The office's own replies and
 * its task board are `office`; text that someone outside the office's
 * control may have written, such as a file, the wiki, a web page or a
 * program's output, is external, and is marked as such before a model
 * reads it.
 */
export type ExternalSource = 'file' | 'wiki' | 'web' | 'sandbox' | 'connection';
export type ToolSource = 'office' | ExternalSource;

export interface ToolMeta {
  id: string;
  /** What a worker does with it, for you; the model reads the tool's own. */
  description: string;
  category: ToolCategory;
  risk: ToolRisk;
  /** Where the result comes from; external results are marked as data. */
  source: ToolSource;
  /** Granted to every worker without being listed in `tools.allowed`. */
  alwaysGranted: boolean;
  /** Granted by this role, and refused to every other. */
  role?: PositionRole;
}

export const TOOL_CATALOG = [
  {
    id: 'read_file',
    description: 'Read a file of the project, or look at an image',
    category: 'filesystem',
    risk: 'low',
    source: 'file',
    alwaysGranted: false,
  },
  {
    id: 'write_file',
    description: 'Write a file in the project',
    category: 'filesystem',
    risk: 'medium',
    source: 'office',
    alwaysGranted: false,
  },
  {
    id: 'list_files',
    description: 'List the files of a folder in the project',
    category: 'filesystem',
    risk: 'low',
    source: 'file',
    alwaysGranted: false,
  },
  {
    id: 'search_wiki',
    description: "Search the project's Markdown files",
    category: 'knowledge',
    risk: 'low',
    source: 'wiki',
    alwaysGranted: false,
  },
  {
    id: 'manage_project_doc',
    description: 'Read the project document and change its sections',
    category: 'project',
    risk: 'medium',
    // The office's own: the plan, the workers' questions and the user's answers
    source: 'office',
    alwaysGranted: false,
  },
  {
    id: 'web_search',
    description:
      'Search the web, with the service set up under Settings, Tools',
    category: 'web',
    risk: 'low',
    source: 'web',
    alwaysGranted: false,
  },
  {
    id: 'web_browse',
    description: 'Read a public web page',
    category: 'web',
    risk: 'medium',
    source: 'web',
    alwaysGranted: false,
  },
  {
    id: 'execute_code',
    description: 'Run a piece of code in the sandbox',
    category: 'execution',
    risk: 'high',
    source: 'sandbox',
    alwaysGranted: false,
  },
  {
    id: 'execute_command',
    description: 'Run a command in the project folder, in the sandbox',
    category: 'execution',
    risk: 'high',
    source: 'sandbox',
    alwaysGranted: false,
  },
  // Runs the scripts of a page in the project
  {
    id: 'take_screenshot',
    description:
      'Take a picture of a page in the project, to check how it looks',
    category: 'execution',
    risk: 'medium',
    source: 'sandbox',
    alwaysGranted: false,
  },
  {
    id: 'ask_user',
    description: 'Ask you a question',
    category: 'communication',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
  },
  {
    id: 'ask_worker',
    description: 'Ask someone else on the team a question',
    category: 'communication',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
  },
  // Granted to a position that lists playbooks (ADR-023)
  {
    id: 'read_playbook',
    description: "Read one of the position's playbooks",
    category: 'knowledge',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
  },
  {
    id: 'submit_plan',
    description: "Hand in the project's plan for your approval",
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
  },
  {
    id: 'notify_worker',
    description: 'Send someone on the team a message that needs no answer',
    category: 'communication',
    risk: 'low',
    source: 'office',
    alwaysGranted: true,
  },
  {
    id: 'respond',
    description: 'Answer a message',
    category: 'communication',
    risk: 'low',
    source: 'office',
    alwaysGranted: true,
  },
  {
    id: 'mark_handled',
    description: 'Close a message that needs no answer',
    category: 'communication',
    risk: 'low',
    source: 'office',
    alwaysGranted: true,
  },
  // Opt-in: a position lists it in tools.allowed
  {
    id: 'write_note',
    description: "Keep a note in the project's long-term memory",
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
  },
  {
    id: 'report_status',
    description: 'Report to the CEO',
    category: 'communication',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'escalate',
    description: 'Put a decision to the CEO or you',
    category: 'communication',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'request_staff',
    description: 'Ask for more people on the team',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'project_complete',
    description: 'Report that the project is done',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'checkpoint_propose',
    description: 'Propose moments in the plan where you look at the work',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'checkpoint_place',
    description: 'Say which tasks a checkpoint of yours is for',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'task_create',
    description: 'Put a task on the board',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'task_assign',
    description: 'Give a task to someone',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'task_update',
    description: 'Accept a task, send it back or change it',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'task_list',
    description: "See the project's tasks",
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'task_list_mine',
    description: 'See their own tasks',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'worker',
  },
  {
    id: 'task_start',
    description: 'Start a task',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'worker',
  },
  {
    id: 'task_block',
    description: 'Say that a task is blocked, and why',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'worker',
  },
  {
    id: 'task_submit',
    description: 'Hand in a task for review',
    category: 'project',
    risk: 'low',
    source: 'office',
    alwaysGranted: false,
    role: 'worker',
  },
] as const satisfies readonly ToolMeta[];

export type ToolId = (typeof TOOL_CATALOG)[number]['id'];

/** Tuple form, as required by `z.enum`. */
export const TOOL_IDS = TOOL_CATALOG.map(tool => tool.id) as unknown as [
  ToolId,
  ...ToolId[],
];

export const ALWAYS_GRANTED_TOOL_IDS: readonly ToolId[] = TOOL_CATALOG.filter(
  tool => tool.alwaysGranted
).map(tool => tool.id);

/** The tools a role grants. */
export function roleToolIds(role: PositionRole): ToolId[] {
  return (TOOL_CATALOG as readonly ToolMeta[])
    .filter(tool => tool.role === role)
    .map(tool => tool.id as ToolId);
}

export function isToolId(id: string): id is ToolId {
  return (TOOL_IDS as readonly string[]).includes(id);
}

/** Where a tool's result comes from, if not from the office itself. */
export function externalSource(id: string): ExternalSource | undefined {
  const tool = (TOOL_CATALOG as readonly ToolMeta[]).find(t => t.id === id);
  return tool === undefined || tool.source === 'office'
    ? undefined
    : tool.source;
}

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

export interface ToolMeta {
  id: string;
  category: ToolCategory;
  risk: ToolRisk;
  /** Granted to every worker without being listed in `tools.allowed`. */
  alwaysGranted: boolean;
  /** Granted by this role, and refused to every other. */
  role?: PositionRole;
}

export const TOOL_CATALOG = [
  {
    id: 'read_file',
    category: 'filesystem',
    risk: 'low',
    alwaysGranted: false,
  },
  {
    id: 'write_file',
    category: 'filesystem',
    risk: 'medium',
    alwaysGranted: false,
  },
  {
    id: 'list_files',
    category: 'filesystem',
    risk: 'low',
    alwaysGranted: false,
  },
  {
    id: 'search_wiki',
    category: 'knowledge',
    risk: 'low',
    alwaysGranted: false,
  },
  {
    id: 'manage_project_doc',
    category: 'project',
    risk: 'medium',
    alwaysGranted: false,
  },
  { id: 'web_search', category: 'web', risk: 'low', alwaysGranted: false },
  { id: 'web_browse', category: 'web', risk: 'medium', alwaysGranted: false },
  {
    id: 'execute_code',
    category: 'execution',
    risk: 'high',
    alwaysGranted: false,
  },
  {
    id: 'execute_command',
    category: 'execution',
    risk: 'high',
    alwaysGranted: false,
  },
  {
    id: 'ask_user',
    category: 'communication',
    risk: 'low',
    alwaysGranted: false,
  },
  {
    id: 'ask_worker',
    category: 'communication',
    risk: 'low',
    alwaysGranted: false,
  },
  { id: 'submit_plan', category: 'project', risk: 'low', alwaysGranted: false },
  {
    id: 'notify_worker',
    category: 'communication',
    risk: 'low',
    alwaysGranted: true,
  },
  {
    id: 'respond',
    category: 'communication',
    risk: 'low',
    alwaysGranted: true,
  },
  {
    id: 'mark_handled',
    category: 'communication',
    risk: 'low',
    alwaysGranted: true,
  },
  // Opt-in: a position lists it in tools.allowed
  { id: 'write_note', category: 'project', risk: 'low', alwaysGranted: false },
  {
    id: 'report_status',
    category: 'communication',
    risk: 'low',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'escalate',
    category: 'communication',
    risk: 'low',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'request_staff',
    category: 'project',
    risk: 'low',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'project_complete',
    category: 'project',
    risk: 'low',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'task_create',
    category: 'project',
    risk: 'low',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'task_assign',
    category: 'project',
    risk: 'low',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'task_update',
    category: 'project',
    risk: 'low',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'task_list',
    category: 'project',
    risk: 'low',
    alwaysGranted: false,
    role: 'project_manager',
  },
  {
    id: 'task_list_mine',
    category: 'project',
    risk: 'low',
    alwaysGranted: false,
    role: 'worker',
  },
  {
    id: 'task_start',
    category: 'project',
    risk: 'low',
    alwaysGranted: false,
    role: 'worker',
  },
  {
    id: 'task_block',
    category: 'project',
    risk: 'low',
    alwaysGranted: false,
    role: 'worker',
  },
  {
    id: 'task_submit',
    category: 'project',
    risk: 'low',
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

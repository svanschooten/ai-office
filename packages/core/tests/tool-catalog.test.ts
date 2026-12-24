import { describe, expect, it } from 'vitest';
import {
  TOOL_CATALOG,
  externalSource,
  type ToolMeta,
} from '../src/tool-catalog';

const SOURCES = ['office', 'file', 'wiki', 'web', 'sandbox'];

describe('tool sources', () => {
  it('names a known source for every tool', () => {
    for (const tool of TOOL_CATALOG as readonly ToolMeta[]) {
      expect(SOURCES, tool.id).toContain(tool.source);
    }
  });

  it('says what each tool does', () => {
    for (const tool of TOOL_CATALOG as readonly ToolMeta[]) {
      expect(tool.description, tool.id).toMatch(/^[A-Z].*[^.]$/);
    }
  });

  it('marks the tools that return outside text as external', () => {
    const external = (TOOL_CATALOG as readonly ToolMeta[])
      .filter(tool => externalSource(tool.id) !== undefined)
      .map(tool => [tool.id, tool.source]);
    expect(Object.fromEntries(external)).toEqual({
      read_file: 'file',
      list_files: 'file',
      search_wiki: 'wiki',
      web_search: 'web',
      web_browse: 'web',
      execute_code: 'sandbox',
      execute_command: 'sandbox',
      take_screenshot: 'sandbox',
    });
  });

  it('knows no source for a tool it does not list', () => {
    expect(externalSource('no_such_tool')).toBeUndefined();
    expect(externalSource('task_list')).toBeUndefined();
    // The plan, the questions and the user's answers are the office's own
    expect(externalSource('manage_project_doc')).toBeUndefined();
  });
});

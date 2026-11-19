import { describe, it, expect } from 'vitest';
import { PositionSchema } from '../../src/data/config/schemas';
import {
  ALWAYS_GRANTED_TOOL_IDS,
  TOOL_CATALOG,
  TOOL_IDS,
} from '../../src/tools/catalog';
import {
  TOOL_FACTORIES,
  ToolContext,
  UnknownToolError,
  WorkerBoundToolId,
  ToolConfigError,
  buildTools,
  resolveToolIds,
  validatePositionTools,
} from '../../src/tools/registry';
import { validatePositionFiles } from '../../src/data/config/loader';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const dummyTool = (id: string) => (() => ({ id }) as never) as () => never;

function makeContext(root: string): ToolContext {
  const ids: WorkerBoundToolId[] = [
    'ask_worker',
    'notify_worker',
    'respond',
    'submit_plan',
    'ask_user',
  ];
  return {
    rootDirectory: root,
    fsPolicy: {},
    settings: {},
    workerTools: Object.fromEntries(
      ids.map(id => [id, dummyTool(id)])
    ) as ToolContext['workerTools'],
  };
}

const basePosition = {
  id: 'writer',
  name: 'Writer',
  description: 'Writes',
  default_backend: 'openai',
  default_model: 'gpt-4',
  system_prompt:
    'You are a writer who writes documents of consistently high quality.',
};

describe('tool registry', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-'));

  it('keeps schema, catalog and registry in sync', () => {
    const schemaIds = (PositionSchema.shape.tools as any)
      .unwrap()
      .shape.allowed.unwrap().element.options as string[];
    const registryIds = Object.keys(TOOL_FACTORIES);
    expect([...schemaIds].sort()).toEqual([...TOOL_IDS].sort());
    expect([...registryIds].sort()).toEqual([...TOOL_IDS].sort());
    expect(TOOL_CATALOG.map(t => t.id).sort()).toEqual([...TOOL_IDS].sort());
  });

  it('always grants only the communication tools', () => {
    expect([...ALWAYS_GRANTED_TOOL_IDS].sort()).toEqual([
      'notify_worker',
      'respond',
    ]);
  });

  it('gives a writer no execution tools', () => {
    const tools = buildTools(
      resolveToolIds(['read_file', 'write_file', 'ask_user']),
      makeContext(root)
    );
    expect(Object.keys(tools).sort()).toEqual([
      'ask_user',
      'notify_worker',
      'read_file',
      'respond',
      'write_file',
    ]);
    expect(tools['execute_command']).toBeUndefined();
    expect(tools['execute_code']).toBeUndefined();
    expect(tools['web_browse']).toBeUndefined();
  });

  it('grants only the always-on tools when nothing is allowed', () => {
    expect(resolveToolIds(undefined).sort()).toEqual([
      'notify_worker',
      'respond',
    ]);
    expect(resolveToolIds([]).sort()).toEqual(['notify_worker', 'respond']);
  });

  it('does not duplicate always-granted tools listed explicitly', () => {
    expect(resolveToolIds(['respond', 'read_file']).sort()).toEqual([
      'notify_worker',
      'read_file',
      'respond',
    ]);
  });

  it('fails when a position lists an unknown tool', () => {
    expect(() =>
      validatePositionTools({ allowed: ['read_file', 'rm_rf'] })
    ).toThrow(UnknownToolError);
    expect(() => resolveToolIds(['hack', 'read_file'])).toThrow(
      'Unknown tool in position: hack'
    );
  });

  it('rejects unknown tools in the position schema', () => {
    const bad = PositionSchema.safeParse({
      ...basePosition,
      tools: { allowed: ['read_file', 'generate_image'] },
    });
    expect(bad.success).toBe(false);
    const good = PositionSchema.safeParse({
      ...basePosition,
      tools: { allowed: ['read_file', 'ask_user'] },
    });
    expect(good.success).toBe(true);
  });

  it('every shipped position passes position validation', () => {
    const dir = path.join(process.cwd(), 'positions');
    const files = fs
      .readdirSync(dir)
      .filter(file => file.endsWith('.yaml'))
      .map(file => path.join(dir, file));
    const failures = validatePositionFiles(files).filter(r => !r.ok);
    expect(failures).toEqual([]);
  });

  it('position validation reports unknown tools and bad tool settings', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'positions-'));
    try {
      const write = (name: string, tools: unknown) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, JSON.stringify({ ...basePosition, tools }));
        return file;
      };
      const [ok, typo, python] = validatePositionFiles([
        write('ok.yaml', { allowed: ['read_file'] }),
        write('typo.yaml', { allowed: ['read_fiel'] }),
        write('python.yaml', {
          allowed: ['execute_code'],
          execute_code: { allowed_executables: ['python'] },
        }),
      ]);
      expect(ok!.ok).toBe(true);
      expect(typo!.ok).toBe(false);
      expect(typo!.error).toContain('tools.allowed');
      expect(python!.ok).toBe(false);
      expect(python!.error).toContain('python');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('only lets execute_code run supported runtimes', () => {
    expect(() =>
      validatePositionTools({
        allowed: ['execute_code'],
        execute_code: { allowed_executables: ['node', 'gcc'] },
      })
    ).toThrow(ToolConfigError);
    expect(
      validatePositionTools({
        allowed: ['execute_code'],
        execute_code: { allowed_executables: ['node'] },
      })
    ).toContain('execute_code');
    // Settings for a tool the position doesn't get are irrelevant
    expect(() =>
      validatePositionTools({
        allowed: ['read_file'],
        execute_code: { allowed_executables: ['python'] },
      })
    ).not.toThrow();
  });

  it('passes allowed_modules through to execute_code', async () => {
    const ctx = makeContext(root);
    ctx.settings = { execute_code: { allowed_modules: ['path'] } };
    const { execute_code } = buildTools(['execute_code'], ctx);
    const tool = execute_code as any;
    const allowed = await tool.execute({ code: "require('path').sep" });
    expect((allowed as { result: string }).result).toBe(path.sep);
    const denied = await tool.execute({ code: "require('os')" });
    expect((denied as { stderr: string }).stderr).toContain('not allowed');
  });
});

import { describe, it, expect, vi } from 'vitest';
import { PositionSchema } from '@svanschooten/ai-office-core/config/schemas';
import {
  ALWAYS_GRANTED_TOOL_IDS,
  TOOL_CATALOG,
  TOOL_IDS,
} from '@svanschooten/ai-office-core/tool-catalog';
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
import { validatePositionFiles } from '@svanschooten/ai-office-core/config/template-validation';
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
    'mark_handled',
    'write_note',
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

  it('grants write_note only when a position lists it', () => {
    expect(resolveToolIds([])).not.toContain('write_note');
    expect(resolveToolIds(['write_note'])).toContain('write_note');
  });

  it('always grants only the communication tools', () => {
    expect([...ALWAYS_GRANTED_TOOL_IDS].sort()).toEqual([
      'mark_handled',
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
      'mark_handled',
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
      'mark_handled',
      'notify_worker',
      'respond',
    ]);
    expect(resolveToolIds([]).sort()).toEqual([
      'mark_handled',
      'notify_worker',
      'respond',
    ]);
  });

  it('does not duplicate always-granted tools listed explicitly', () => {
    expect(resolveToolIds(['respond', 'read_file']).sort()).toEqual([
      'mark_handled',
      'notify_worker',
      'read_file',
      'respond',
    ]);
  });

  it("fails when a position lists another role's tool", () => {
    for (const tool of ['project_complete', 'escalate', 'task_create']) {
      expect(() => validatePositionTools({ allowed: [tool] })).toThrow(
        'Only a project_manager position may use'
      );
    }
    expect(() =>
      validatePositionTools({ allowed: ['task_submit'] }, 'project_manager')
    ).toThrow('Only a worker position may use');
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
    const dir = path.join(process.cwd(), 'packages/core/positions');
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
      const [ok, typo, empty] = validatePositionFiles([
        write('ok.yaml', { allowed: ['read_file'] }),
        write('typo.yaml', { allowed: ['read_fiel'] }),
        write('empty.yaml', {
          allowed: ['execute_code'],
          execute_code: { languages: [] },
        }),
      ]);
      expect(ok!.ok).toBe(true);
      expect(typo!.ok).toBe(false);
      expect(typo!.error).toContain('tools.allowed');
      expect(empty!.ok).toBe(false);
      expect(empty!.error).toContain('languages');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects execute_code without any language', () => {
    expect(() =>
      validatePositionTools({
        allowed: ['execute_code'],
        execute_code: { languages: [] },
      })
    ).toThrow(ToolConfigError);
    expect(
      validatePositionTools({
        allowed: ['execute_code'],
        execute_code: { languages: ['python'] },
      })
    ).toContain('execute_code');
    // Settings for a tool the position doesn't get are irrelevant
    expect(() =>
      validatePositionTools({
        allowed: ['read_file'],
        execute_code: { languages: [] },
      })
    ).not.toThrow();
  });

  it('builds execution tools only with a sandbox runner', async () => {
    const ctx = makeContext(root);
    expect(() => buildTools(['execute_code'], ctx)).toThrow('sandbox runner');

    const run = vi.fn().mockResolvedValue({
      stdout: 'hi\n',
      stderr: '',
      exitCode: 0,
      truncated: false,
      timedOut: false,
    });
    ctx.execution = { runner: { kind: 'docker', run }, network: 'egress' };
    ctx.settings = {
      execute_code: { languages: ['python'], timeout: 1234 },
    };
    const { execute_code } = buildTools(['execute_code'], ctx);
    await (execute_code as any).execute({
      language: 'python',
      code: 'print("hi")',
    });
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        cmd: 'python3',
        stdin: 'print("hi")',
        workspace: root,
        timeoutMs: 1234,
        network: 'egress',
      })
    );
  });
});

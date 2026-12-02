import { describe, it, expect, vi, beforeAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createExecuteCodeTool } from '../../../src/tools/builtin/codeTools';
import { createExecuteCommandTool } from '../../../src/tools/builtin/shellTools';
import { ContainerRunner } from '../../../src/runtime/execution/container-runner';
import type {
  ExecutionRunner,
  RunRequest,
  RunResult,
} from '../../../src/runtime/execution/types';
import {
  TEST_IMAGE,
  WARM_UP_TIMEOUT_MS,
  dockerWithImage,
  execConfig,
  tempDir,
  warmUpDocker,
} from '../../runtime/execution/helpers';

const ok: RunResult = {
  stdout: 'ok',
  stderr: '',
  exitCode: 0,
  truncated: false,
  timedOut: false,
};

function fakeRunner() {
  const run = vi.fn<(request: RunRequest) => Promise<RunResult>>(
    async () => ok
  );
  const runner: ExecutionRunner = { kind: 'docker', run };
  return { runner, run };
}

describe('execute_code', () => {
  it('passes the script to the runner on stdin', async () => {
    const { runner, run } = fakeRunner();
    const tool = createExecuteCodeTool(
      { runner, workspace: '/projects/a', timeoutMs: 1234, image: 'py:1' },
      ['javascript', 'python']
    );
    const result = await tool.execute({ language: 'python', code: 'print(1)' });
    expect(result).toEqual(ok);
    expect(run).toHaveBeenCalledWith({
      cmd: 'python3',
      args: ['-'],
      stdin: 'print(1)',
      workspace: '/projects/a',
      timeoutMs: 1234,
      image: 'py:1',
    });
  });

  it('only offers the position languages', () => {
    const { runner } = fakeRunner();
    const tool = createExecuteCodeTool(
      { runner, workspace: '/p', timeoutMs: 1 },
      ['bash']
    );
    expect(
      tool.inputSchema?.safeParse({ language: 'javascript', code: '1' }).success
    ).toBe(false);
    expect(() =>
      createExecuteCodeTool({ runner, workspace: '/p', timeoutMs: 1 }, [])
    ).toThrow(/at least one language/);
  });

  it('no longer uses node:vm', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../../../src/tools/builtin/codeTools.ts'),
      'utf8'
    );
    expect(source).not.toMatch(/node:vm/);
  });
});

describe('execute_command', () => {
  it('runs allowed commands through the runner', async () => {
    const { runner, run } = fakeRunner();
    const tool = createExecuteCommandTool(
      { runner, workspace: '/projects/a', timeoutMs: 500, network: 'egress' },
      ['git']
    );
    await tool.execute({ command: 'git', args: ['status'], cwd: 'sub' });
    expect(run).toHaveBeenCalledWith({
      cmd: 'git',
      args: ['status'],
      cwd: 'sub',
      workspace: '/projects/a',
      timeoutMs: 500,
      network: 'egress',
    });
  });

  it('rejects commands outside the allowlist without running them', async () => {
    const { runner, run } = fakeRunner();
    const tool = createExecuteCommandTool(
      { runner, workspace: '/p', timeoutMs: 1 },
      ['ls']
    );
    const result = await tool.execute({ command: 'whoami' });
    expect(result.stderr).toContain('Command whoami is not allowed');
    expect(run).not.toHaveBeenCalled();
  });
});

describe.skipIf(!dockerWithImage())('execution tools in docker', () => {
  const runner = new ContainerRunner(
    'docker',
    execConfig({ image: TEST_IMAGE })
  );

  beforeAll(warmUpDocker, WARM_UP_TIMEOUT_MS + 10_000);

  it('keeps the audit escape inside the sandbox', async () => {
    const workspace = tempDir('tool-ws');
    process.env.AI_OFFICE_TEST_SECRET = 'leak';
    try {
      const tool = createExecuteCodeTool({
        runner,
        workspace,
        timeoutMs: 60_000,
      });
      const result = await tool.execute({
        language: 'javascript',
        code: `const p = console.log.constructor('return process')();
               console.log(p.env.AI_OFFICE_TEST_SECRET ?? 'no secret', p.cwd());`,
      });
      expect(result.stdout.trim()).toBe('no secret /workspace');
    } finally {
      delete process.env.AI_OFFICE_TEST_SECRET;
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  }, 120_000);

  it('confines node -e to the workspace', async () => {
    const workspace = tempDir('tool-ws');
    try {
      const tool = createExecuteCommandTool(
        { runner, workspace, timeoutMs: 60_000 },
        ['node']
      );
      const result = await tool.execute({
        command: 'node',
        args: [
          '-e',
          `require('fs').readFileSync(${JSON.stringify(path.join(__dirname, 'executionTools.test.ts'))})`,
        ],
      });
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toMatch(/ENOENT/);
    } finally {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  }, 120_000);
});

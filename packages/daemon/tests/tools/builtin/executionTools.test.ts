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
    // An error, as nothing ran: it has no outcome
    await expect(tool.execute({ command: 'whoami' })).rejects.toThrow(
      'Command whoami is not allowed'
    );
    expect(run).not.toHaveBeenCalled();
  });

  /** What ran for this input, with node and ls allowed; and what was said. */
  async function given(input: { command: string; args?: string[] }) {
    const { runner, run } = fakeRunner();
    const tool = createExecuteCommandTool(
      { runner, workspace: '/p', timeoutMs: 1 },
      ['node', 'ls']
    );
    let refused = '';
    try {
      await tool.execute(input);
    } catch (error) {
      refused = String(error);
    }
    const request = run.mock.calls[0]?.[0];
    return {
      ran: request && [request.cmd, ...(request.args ?? [])],
      refused,
    };
  }

  // As small models write it
  it.each([
    [{ command: 'node --test a.test.js' }, ['node', '--test', 'a.test.js']],
    [{ command: ' ls  -la ' }, ['ls', '-la']],
    [
      { command: 'node --test', args: ['a.test.js'] },
      ['node', '--test', 'a.test.js'],
    ],
    // The same arguments twice
    [
      { command: 'node --test a.test.js', args: ['--test', 'a.test.js'] },
      ['node', '--test', 'a.test.js'],
    ],
    [
      { command: `node -e "console.log('a; b' + \\"c\\")"` },
      ['node', '-e', `console.log('a; b' + "c")`],
    ],
    [{ command: "node 'my file.js' ''" }, ['node', 'my file.js', '']],
    // Alone in the command, args are never read as a line
    [
      { command: 'node', args: ['-e', 'a | b; $(c)'] },
      ['node', '-e', 'a | b; $(c)'],
    ],
  ])('takes a whole line as the command: %j', async (input, ran) => {
    expect((await given(input)).ran).toEqual(ran);
  });

  it.each([
    'whoami --all',
    'sh -c "node a.js"',
    '/usr/bin/node a.js',
    '"node a.js"',
    'nodejs a.js',
    '',
  ])(
    'still refuses a line that starts with another command: %j',
    async line => {
      const { ran, refused } = await given({ command: line });
      expect(ran).toBeUndefined();
      expect(refused).toContain('is not allowed. Allowed commands: node, ls');
    }
  );

  it.each([
    'node a.js && whoami',
    'node a.js; whoami',
    'node a.js | whoami',
    'node a.js > out.txt',
    'node a.js 2>&1',
    'node $(whoami)',
    'node "$(whoami)"',
    'node `whoami`',
    'ls $HOME',
    'node a.js\nwhoami',
    'node "a.js',
  ])('runs nothing of a line that needs a shell: %j', async line => {
    const { ran, refused } = await given({ command: line });
    expect(ran).toBeUndefined();
    expect(refused).toContain('no shell');
    expect(refused).toContain('args');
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
